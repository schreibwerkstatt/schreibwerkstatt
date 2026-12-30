// figurPflegeMethods — Katalog-Pflege in der Figurenkarte, gespreadet in
// cards/figuren-card.js:
//   * Steckbrief bearbeiten: figur-granular über PATCH /figures/:book_id/:fig_id
//     (db/figures/patch.js). Der Server merkt sich die geänderten Felder
//     (`manual_fields`) — die Komplettanalyse überschreibt genau diese nicht mehr
//     (Abzeichen «vom Autor gepflegt» in der Liste). «Analyse-Werte übernehmen»
//     gibt ein Feld oder alle wieder frei.
//   * Zeilen-Mechanik (Titel öffnet das Bearbeiten, Chevron/Zeilenkörper klappen
//     auf), Inline-Edit-Commit bei Klick daneben, Aktionsmenü und Sammel-Löschen
//     der verwaisten Figuren.
//   * Umbenennen (Name/Kurzname): danach bietet die Karte «Auch im Text ersetzen»
//     an — öffnet den Bucheditor mit vorbelegtem Suchen/Ersetzen (Namensformen,
//     Gross/Klein) und der Vorschau aller Stellen (book-editor/replace-preview.js).
//     Den alten Namen hält der Server zugleich als Alias (db/figures/patch.js).
//   * «Zusammenführen mit …» (aktive und verwaiste Figuren) ist der geteilte
//     Merge-Picker aller Katalog-Listen (book/entity-merge-picker.js); hier nur
//     dessen Reset beim Buchwechsel.
//   * Kennungswechsel: die Komplettanalyse vergibt `fig_id` neu, die Zeile
//     (`row_id` = figures.id) bleibt. Jede Schreibanfrage der Karte (Steckbrief,
//     Schulweg, Berufsweg/Hobbys) schickt die gesehene Zeilen-ID als `expect_id`
//     mit; der Server antwortet 409 FIGURE_CHANGED, wenn die fig_id inzwischen
//     eine andere Figur bezeichnet (routes/figure-expect.js). Ein Katalog-Reload
//     mit verschobener Zuordnung schliesst offene Formulare mit Hinweis und zieht
//     Auswahl, Lebenslauf-Spalten und Permalink auf die neuen fig_ids
//     (`_figurIdentitaetAbgleich`).
//   * Der Steckbrief vergleicht beim Speichern mit dem Stand beim Öffnen
//     (`figurEditOrig`), nicht mit dem Live-Katalog: ein Feld, das ein anderer
//     Tab inzwischen gepflegt hat, wird nicht zurückgesetzt; hat der User selbst
//     dasselbe Feld geändert, meldet die Karte den Konflikt, statt zu überschreiben.
//
// Kein `get x()` in diesem gespreadeten Modul (Spread-Getter-Falle).

import { rowIdMap, idRemap } from '../row-identity.js';
import { sendJson } from '../utils/net.js';
import { tFetchError, tLive } from '../i18n.js';
import { FIGUR_TYPEN } from './figur-typen.js';
import { SCHICHT_LEVEL } from '../graph/constants.js';
import { isSelectedBook } from '../cards/book-guard.js';
import { isRowBodyClick, isFloatingLayerClick } from '../row-click.js';
import { EVT } from '../events.js';

// Präsenz-Stufen — Persistenz-Konstante, deckungsgleich mit dem Prompt-Enum
// (prompts/komplett/schemas.js) und den i18n-Keys figuren.praesenz.<key>.
const PRAESENZ_KEYS = ['zentral', 'regelmaessig', 'punktuell', 'randfigur'];

// Bearbeitbare Steckbrief-Felder in Formular-Reihenfolge. Teilmenge von
// db/figures/patch.js#PATCHABLE_FIELDS (gleiche Längen). `spell`: LanguageTool auf
// Prosafeldern (public/CLAUDE.md); Namen, Geschlecht und Datum sind keine Prosa.
// `area`: mehrzeilig.
export const FIGUR_EDIT_FIELDS = [
  { key: 'name', max: 200 },
  { key: 'kurzname', max: 200 },
  { key: 'typ', options: 'typ' },
  { key: 'geschlecht', max: 60 },
  { key: 'geburtstag', max: 100 },
  // Gehören zusammen (db/figures/patch.js): ein Datum setzt den Schalter, ausgeschaltet
  // fällt das Datum.
  { key: 'verstorben', flag: true },
  { key: 'todestag', max: 100 },
  { key: 'beruf', max: 200, spell: true },
  { key: 'rolle', max: 400, spell: true },
  { key: 'praesenz', options: 'praesenz' },
  // Ja/Nein: die Ich-Erzählstimme (figures.ist_erzaehler) — die Alters-Analyse ordnet ihr
  // die Ich-Sätze der Erzählung zu.
  { key: 'ist_erzaehler', flag: true },
  { key: 'sozialschicht', options: 'schicht' },
  { key: 'wohnadresse', max: 400, spell: true },
  { key: 'beschreibung', max: 4000, spell: true, area: true },
  { key: 'aeusseres', max: 4000, spell: true, area: true },
  { key: 'stimme', max: 4000, spell: true, area: true },
  { key: 'hintergrund', max: 4000, spell: true, area: true },
  { key: 'motivation', max: 4000, spell: true, area: true },
  { key: 'konflikt', max: 4000, spell: true, area: true },
  { key: 'entwicklung', max: 4000, spell: true, area: true },
];

const _norm = (v) => (v == null ? '' : String(v).trim());

// Angebote «Auch im Text ersetzen» nach einem Speichern: je geändertem Name/
// Kurzname ein Paar alt → neu, längster alter Name zuerst (sonst ersetzte
// «Anna» → «Lena» schon das «Anna» in «Anna Berg», bevor dessen Paar läuft).
export function figurRenameOffers(fig, fields) {
  const out = [];
  for (const k of ['name', 'kurzname']) {
    if (!(k in fields)) continue;
    const alt = _norm(fig?.[k]);
    const neu = _norm(fields[k]);
    if (alt && neu && alt !== neu && !out.some(o => o.old === alt)) out.push({ old: alt, new: neu });
  }
  return out.sort((a, b) => b.old.length - a.old.length);
}

/** Pure: geänderte Felder zwischen Ausgangsstand (Figur oder Snapshot beim Öffnen)
 *  und Formular-Entwurf ({ key: wert|null }). */
export function figurEditDiff(fig, draft) {
  const out = {};
  for (const d of FIGUR_EDIT_FIELDS) {
    if (d.flag) {
      if (!!draft?.[d.key] !== !!fig?.[d.key]) out[d.key] = !!draft?.[d.key];
      continue;
    }
    const next = _norm(draft?.[d.key]);
    if (next !== _norm(fig?.[d.key])) out[d.key] = next || null;
  }
  return out;
}

const _feldWert = (d, obj) => (d.flag ? !!obj?.[d.key] : _norm(obj?.[d.key]));

/** Pure: Felder des Entwurfs (`fields` aus figurEditDiff), die seit dem Öffnen
 *  (`orig`) auch im Katalog (`live`) geändert wurden — auf einen anderen Wert als
 *  den eigenen. Diese würde ein Speichern still überschreiben. */
export function figurEditKonflikte(orig, fields, live) {
  const out = [];
  for (const d of FIGUR_EDIT_FIELDS) {
    if (!(d.key in fields)) continue;
    const jetzt = _feldWert(d, live);
    if (jetzt !== _feldWert(d, orig) && jetzt !== _feldWert(d, fields)) out.push(d.key);
  }
  return out;
}

/** Pure: Query-Teil der Vorbedingung «noch dieselbe Figur» ('' ohne row_id). */
export function figurExpectQuery(f) {
  return f?.row_id != null ? `?expect_id=${encodeURIComponent(f.row_id)}` : '';
}

export const figurPflegeMethods = {
  figurEditFields() { return FIGUR_EDIT_FIELDS; },

  // Optionen der Schlüssel-Felder (Combobox). Label aus i18n, Wert = Persistenz-Key.
  figurEditOptions(kind) {
    const keys = kind === 'typ' ? FIGUR_TYPEN
      : kind === 'praesenz' ? PRAESENZ_KEYS
      : Object.keys(SCHICHT_LEVEL);
    const prefix = kind === 'typ' ? 'figuren.type.' : kind === 'praesenz' ? 'figuren.praesenz.' : 'figuren.schicht.';
    return keys.map(k => ({ value: k, label: tLive(prefix + k) }));
  },

  // Zeile (DESIGN.md «Listen-Anriss»): Titel-Klick öffnet das Bearbeiten, Chevron
  // und übriger Zeilenkörper klappen auf/zu. Eine Zeile im Bearbeiten-Modus klappt
  // nicht zu; ein offenes Formular einer anderen Figur wird vorher gespeichert.
  async openFigurEdit(f) {
    if (this.figurEditId === f.id) return;
    if (!await this._commitOtherFigurEdit(f)) return;
    Alpine.store('catalogUi').selectedFigurId = f.id;
    this.startFigurEdit(f);
  },

  async figurToggleOpen(f) {
    if (this.figurEditId === f.id) return;
    if (!await this._commitOtherFigurEdit(f)) return;
    const ui = Alpine.store('catalogUi');
    ui.selectedFigurId = ui.selectedFigurId === f.id ? null : f.id;
  },

  figurRowBodyClick(f, ev) {
    if (isRowBodyClick(ev)) this.figurToggleOpen(f);
  },

  // Offenes Formular einer ANDEREN Figur committen, bevor eine neue Zeile aufgeht —
  // nie still verwerfen. false = Speichern gescheitert (Formular bleibt offen).
  async _commitOtherFigurEdit(f) {
    const openId = this.figurEditId;
    if (openId == null || openId === f.id) return true;
    const prev = Alpine.store('catalog').figuren.find(x => x.id === openId);
    if (!prev) { this.cancelFigurEdit(); return true; }
    await this.commitFigurEdit(prev);
    return this.figurEditId !== openId;
  },

  // Klick daneben (Inline-Edit, public/CLAUDE.md «Edit-Formulare»): nur wenn noch
  // dieselbe Figur offen ist und kein Request läuft; ein leerer Name verwirft den
  // Entwurf. Klicks in schwebende Ebenen (Rechtschreib-Popover, Dialog) zählen nicht.
  async commitFigurEdit(f, ev) {
    if (ev && isFloatingLayerClick(ev)) return;
    if (this.figurEditId !== f?.id || this.figurEditBusy) return;
    if (!_norm(this.figurEditDraft?.name)) { this.cancelFigurEdit(); return; }
    await this.saveFigurEdit(f);
  },

  // Aktionsmenü einer Figurenzeile (action-menu.js); Ziel = fig_id. Im Formular
  // bleibt der native Rechtsklick des Textfelds.
  figurOpenMenu(ev, f) {
    if (this.figurEditId === f.id) return;
    this.openActionMenu(ev, 'figur:' + f.id, f.id);
  },
  figurMenuFigur() {
    return Alpine.store('catalog').figuren.find(f => f.id === this.actionMenuTarget) || null;
  },

  // Knoten im Figuren-Graph (alle drei Modi, graph/shared.js): dasselbe Menue,
  // Schluessel `figurgraph:`. Knoten ohne Katalog-Figur (Hilfsknoten) oeffnen nichts.
  figurGraphOpenMenu(ev, nodeId) {
    const f = nodeId == null ? null : Alpine.store('catalog').figuren.find(x => x.id === nodeId);
    if (!f) { this.closeActionMenu(); return; }
    this.openActionMenu(ev, 'figurgraph:' + f.id, f.id, { mark: false });
  },

  // Der Schluessel wird VOR dem ersten await gelesen: das Menue schliesst nach
  // dem Eintrag und leert ihn.
  _figurMenuFromGraph() {
    return !!this.actionMenuKey?.startsWith('figurgraph:');
  },

  // Bearbeiten aus dem Graph: das Formular steht in der Liste — erst dorthin
  // (verlaesst auch das Vollbild), dann oeffnen.
  async figurMenuEdit(f) {
    if (!f) return;
    if (this._figurMenuFromGraph()) await this._openFigurFromGraph(f.id);
    return this.openFigurEdit(f);
  },

  // Eintraege, die die Karte verlassen (Sprung in den Text, aehnliche Stellen):
  // aus dem Graph-Vollbild zuerst heraus, sonst laege das Ziel dahinter.
  async figurMenuLeave(f, fn) {
    if (!f) return;
    if (this._figurMenuFromGraph() && this.figurenGraphFullscreen) await this.toggleFigurenGraphFullscreen();
    return fn(f);
  },

  // Verwaiste Figuren («nicht mehr im Text»), Sammel-Löschen wie bei Schauplätzen/Szenen.
  figurStaleCount() {
    const figuren = Alpine.store('catalog').figuren;
    return this._memo('stale', [figuren], () => figuren.filter(f => f.stale).length);
  },

  async deleteAllStaleFiguren() {
    const n = this.figurStaleCount();
    const bookId = Alpine.store('nav').selectedBookId;
    if (!n || !bookId || this.figurStaleDeleting) return;
    const app = window.__app;
    if (!await app.appConfirm({
      message: app.tn('figuren.confirmDeleteAllStale', n),
      confirmLabel: tLive('common.delete'), danger: true,
    })) return;
    this.figurStaleDeleting = true;
    try {
      await sendJson(`/figures/${encodeURIComponent(bookId)}/stale`, 'DELETE');
      if (isSelectedBook(bookId)) await app.loadFiguren(bookId);
    } catch (e) {
      console.error('[deleteAllStaleFiguren]', e);
      if (isSelectedBook(bookId)) Alpine.store('catalogUi').figurenStatus = tFetchError(e) || tLive('common.deleteFailed');
    } finally {
      this.figurStaleDeleting = false;
    }
  },

  startFigurEdit(f) {
    const werte = () => Object.fromEntries(FIGUR_EDIT_FIELDS.map(d => [d.key, d.flag ? !!f[d.key] : (f[d.key] ?? '')]));
    this.figurEditId = f.id;
    this.figurEditRowId = f.row_id ?? null;
    this.figurEditOrig = werte();
    this.figurEditDraft = werte();
    this.figurEditError = '';
    this.figurIdentityNotice = '';
  },

  cancelFigurEdit() {
    this.figurEditId = null;
    this.figurEditRowId = null;
    this.figurEditOrig = {};
    this.figurEditDraft = {};
    this.figurEditError = '';
  },

  async saveFigurEdit(f) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.figurEditBusy || this.figurEditId !== f.id) return;
    const orig = this.figurEditOrig || {};
    const fields = figurEditDiff(orig, this.figurEditDraft);
    if (!Object.keys(fields).length) { this.cancelFigurEdit(); return; }
    if ('name' in fields && !fields.name) { this.figurEditError = tLive('figuren.edit.nameRequired'); return; }
    // Ein selbst geändertes Feld lautet im Katalog inzwischen anders (anderer Tab,
    // Analyse-Lauf): melden statt überschreiben. Der neue Katalogwert wird die
    // Vergleichsbasis — ein zweites Speichern ist die bewusste Entscheidung.
    const konflikte = figurEditKonflikte(orig, fields, f);
    if (konflikte.length) {
      const flags = new Set(FIGUR_EDIT_FIELDS.filter(d => d.flag).map(d => d.key));
      this.figurEditOrig = { ...orig, ...Object.fromEntries(konflikte.map(k => [k, flags.has(k) ? !!f[k] : (f[k] ?? '')])) };
      this.figurEditError = tLive('figuren.edit.conflict', { felder: konflikte.map(k => tLive('figuren.field.' + k)).join(', ') });
      return;
    }
    this.figurEditBusy = true;
    this.figurEditError = '';
    try {
      await sendJson(`/figures/${encodeURIComponent(bookId)}/${encodeURIComponent(f.id)}`, 'PATCH', {
        fields, expect_id: this.figurEditRowId ?? f.row_id ?? undefined,
      });
      if (!isSelectedBook(bookId)) return;
      this.cancelFigurEdit();
      this.figurPflegeMessage = tLive('figuren.edit.saved', { name: fields.name || f.name });
      this.figurRenameOffers = figurRenameOffers(orig, fields);
      await window.__app.loadFiguren(bookId);
      // Die Geburt für die Schullaufbahn rechnet der Server — nach einem neuen
      // Geburtsdatum neu holen, sonst rechnet der Steckbrief mit dem alten.
      // Dieselbe Geburt trägt Alterstabelle und Lebenslauf (`geburten`).
      if ('geburtstag' in fields) {
        this.loadFigurenSchulwege?.();
        if (this.figurenAlterData) this.loadFigurenAlter?.();
      }
    } catch (e) {
      if (this._figurChangedHandled(e, bookId)) return;
      console.error('[saveFigurEdit]', e);
      if (isSelectedBook(bookId)) this.figurEditError = tFetchError(e) || tLive('figuren.edit.saveError');
    } finally {
      this.figurEditBusy = false;
    }
  },

  // Feldname ohne den Doppelpunkt, den die Steckbrief-Zeilen tragen.
  figurFeldLabel(key) {
    return tLive('figuren.field.' + key).replace(/\s*:$/, '');
  },

  // «Analyse-Werte übernehmen»: ein geschütztes Feld (`key`) oder alle freigeben. Verwirft
  // die eigene Angabe, darum mit Rückfrage.
  async restoreFigurAnalysis(f, key = null) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !f?.manual_fields?.length || this.figurRestoreBusy) return;
    const app = window.__app;
    if (!await app.appConfirm({
      message: key ? tLive('figuren.restore.confirmField', { name: f.name, feld: this.figurFeldLabel(key) })
        : tLive('figuren.restore.confirm', { name: f.name }),
      confirmLabel: tLive('figuren.restore.action'),
    })) return;
    this.figurRestoreBusy = true;
    try {
      await sendJson(`/figures/${encodeURIComponent(bookId)}/${encodeURIComponent(f.id)}/restore-analysis`, 'POST', {
        fields: key ? [key] : undefined, expect_id: f.row_id ?? undefined,
      });
      if (!isSelectedBook(bookId)) return;
      await app.loadFiguren(bookId);
      // Geburt für Schullaufbahn, Alterstabelle und Lebenslauf rechnet der Server.
      if (!key || key === 'geburtstag') {
        this.loadFigurenSchulwege?.();
        if (this.figurenAlterData) this.loadFigurenAlter?.();
      }
    } catch (e) {
      if (this._figurChangedHandled(e, bookId)) return;
      console.error('[restoreFigurAnalysis]', e);
      if (isSelectedBook(bookId)) Alpine.store('catalogUi').figurenStatus = tFetchError(e) || tLive('figuren.edit.saveError');
    } finally {
      this.figurRestoreBusy = false;
    }
  },

  // 409 FIGURE_CHANGED einer Figuren-Schreibanfrage: die fig_id bezeichnet seit
  // dem Öffnen eine andere Figur (Komplettanalyse). Offene Formulare schliessen,
  // Hinweis zeigen, Katalog neu laden (der Watcher zieht dann Auswahl und Listen
  // nach). true = behandelt.
  _figurChangedHandled(e, bookId) {
    if (e?.code !== 'FIGURE_CHANGED' || !isSelectedBook(bookId)) return false;
    this._figurFormulareSchliessen();
    this.figurIdentityNotice = tFetchError(e);
    window.__app.loadFiguren(bookId);
    return true;
  },

  _figurFormulareSchliessen() {
    this.cancelFigurEdit();
    this.cancelFigurSchulEdit?.();
    this.cancelFigurStationEdit?.();
  },

  // Katalog geladen (Watcher in cards/figuren-card.js): hat sich die Zuordnung
  // fig_id → Zeile verschoben (Komplettanalyse), zeigen offene Formulare, Auswahl
  // und die nach fig_id geschlüsselten Nebendaten auf andere Figuren. Ein Formular
  // der betroffenen Figur wird geschlossen (nie auf eine andere Figur committet),
  // Auswahl und Lebenslauf-Spalten folgen ihrer Zeile, Schulwege/Stationen/Plot-
  // Rückverweise laden neu. Leerer Katalog (Buchwechsel) setzt nur neu auf.
  _figurIdentitaetAbgleich(figuren) {
    const book = String(Alpine.store('nav').selectedBookId ?? '');
    const prev = this._figurRowIds;
    const next = rowIdMap(figuren);
    const sameBook = this._figurRowIdsBookId === book;
    this._figurRowIds = next;
    this._figurRowIdsBookId = book;
    if (!prev || !sameBook || !figuren?.length) return;
    const diff = idRemap(prev, next);
    if (!diff) return;
    const { remap, moved } = diff;
    const betroffen = (id) => id != null && remap.has(id) && remap.get(id) !== id;
    const neu = (id) => (id != null && remap.has(id) ? remap.get(id) : id);
    let geschlossen = false;
    if (betroffen(this.figurEditId)) { this.cancelFigurEdit(); geschlossen = true; }
    if (betroffen(this.figurSchulEditId)) { this.cancelFigurSchulEdit?.(); geschlossen = true; }
    if (betroffen(this.figurStationEdit?.figId)) { this.cancelFigurStationEdit?.(); geschlossen = true; }
    if (geschlossen) this.figurIdentityNotice = tLive('figuren.identityChanged');
    if (betroffen(this.actionMenuTarget)) this.closeActionMenu?.();
    const ids = [];
    for (const id of this.figurenLebenslaufIds || []) {
      const n = neu(id);
      if (n != null && !ids.includes(n)) ids.push(n);
    }
    if (ids.join('|') !== (this.figurenLebenslaufIds || []).join('|')) this.figurenLebenslaufIds = ids;
    const ui = Alpine.store('catalogUi');
    if (betroffen(ui.selectedFigurId)) {
      const n = neu(ui.selectedFigurId);
      if (n != null) window.__app?._renameHashEntry?.('figur', ui.selectedFigurId, n);
      ui.selectedFigurId = n;
    }
    if (betroffen(this.figurenAlterOpenId)) this.figurenAlterOpenId = neu(this.figurenAlterOpenId);
    if (!moved) return;
    this._resetMergePick?.();
    // Der Alters-Index ist nach fig_id geschlüsselt: bis zur Antwort lieber leer als
    // die Alter und Belege einer anderen Figur.
    if (this.figurenAlterData) {
      this.figurenAlterData = null;
      this.loadFigurenAlter?.();
    }
    this.loadFigurenSchulwege?.();
    this.loadFigurenStationen?.();
    this.loadPlotBacklinks?.('figure');
  },

  // Ausgangsstand des Abgleichs: der Katalog steht oft schon, bevor die Karte ihn
  // beobachtet (erster Mount, View-Reset) — ohne Merken bliebe der erste
  // Kennungswechsel danach unbemerkt.
  _merkeFigurRowIds() {
    this._figurRowIds = rowIdMap(Alpine.store('catalog').figuren);
    this._figurRowIdsBookId = String(Alpine.store('nav').selectedBookId ?? '');
  },

  // Buchwechsel/View-Reset: Formular, Merge-Auswahl und Meldung gehören zum alten Buch.
  _resetFigurPflege() {
    this.cancelFigurEdit();
    this.figurIdentityNotice = '';
    this._figurRowIds = null;
    this._figurRowIdsBookId = null;
    this.figurEditBusy = false;
    this.figurStaleDeleting = false;
    this.closeActionMenu?.();
    this._resetMergePick();
    this.figurPflegeMessage = '';
    this.figurRenameOffers = [];
  },

  // «Auch im Text ersetzen»: Bucheditor öffnen (ganzes Buch), Suchen/Ersetzen
  // mit Namensformen und Gross/Klein vorbelegen, Vorschau offen. Ersetzt wird
  // erst dort, nach Durchsicht.
  async replaceRenameInText(offer) {
    const app = window.__app;
    if (!app || !offer) return;
    this.figurRenameOffers = this.figurRenameOffers.filter(o => o !== offer);
    if (!app.showBookEditorCard) await app.toggleBookEditorCard?.();
    window.dispatchEvent(new CustomEvent(EVT.BOOK_EDITOR_FIND_REPLACE, {
      detail: { term: offer.old, replace: offer.new, caseSensitive: true, wholeWord: false, nameForms: true, preview: true },
    }));
  },
};
