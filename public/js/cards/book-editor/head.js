// Teil von bookEditorCard (Facade cards/book-editor-card.js): Titel-Kopf
// (Dachzeile · Titel · Lead) über jedem Beitrag im Stream — nur in
// publizistischen Büchern. Methoden in den Card-Scope gespreadet.
//
// Der Kopf ist Metadata der Seite (`page_headline`), nicht ihr Text. Darum steht
// er AUSSERHALB von `.book-editor-page-body`: er gelangt weder in `block.html`
// noch in den Dirty-Vergleich, den Undo-Verlauf oder Find/Replace (die alle nur
// `[data-book-editor-page]` lesen), und er bewegt `pages.updated_at` nicht — die
// Save-Queue und der Konflikt-Schutz sehen ihn gar nicht. Gespeichert wird über
// `PUT /headline/page/:id`, dieselbe Route wie Titel-Werkstatt und Notebook-Kopf,
// beim Verlassen des Feldes.
//
// Leere Felder stehen nur am aktiven Beitrag (dort schreibt man gerade); an
// allen anderen nimmt ein leerer Kopf keinen Platz weg. Der Teaser fehlt mit
// Absicht — er gehört in Übersichten (channels.js#HEADLINE_HEAD_FIELDS).
//
// Zwei Stände je Feld: `heads` ist der vom Server bestätigte, `headInputs`
// die eigene Eingabe, solange sie nicht bestätigt ist (getippt, Save läuft
// oder scheiterte). Das Feld zeigt die Eingabe vor dem Server-Stand
// (`headFieldValue`). Sonst setzte jede Antwort, die `heads` neu zuweist, alle
// Felder auf den Server-Stand zurück — auch das, in dem gerade getippt wird
// (Tab von der Dachzeile in den Titel, Antwort kommt nach den ersten Zeichen),
// und eine gescheiterte Eingabe verschwände beim nächsten Speichern daneben.

import { fetchJson, autosizeTextarea } from '../../utils.js';
import { isImeComposing } from '../../utils/keys.js';
import { sendJson } from '../../utils/net.js';
import { HEADLINE_HEAD_FIELDS, HEADLINE_LONG_FIELDS } from '../../headline/channels.js';
import { isJournalisticBuchtyp } from '../feature-registry.js';
import { EVT } from '../../events.js';

const _pick = (h) => Object.fromEntries(HEADLINE_HEAD_FIELDS.map(f => [f, (h && h[f]) || '']));

export const bookEditorHeadMethods = {
  headAvailable() {
    return isJournalisticBuchtyp(window.__app?.currentBuchtyp?.());
  },

  /** Alle Köpfe des Buchs in einem Call. Nicht fatal: ohne sie fehlt nur die
   *  Anzeige, der Stream bleibt bearbeitbar. `token` = Lade-Token der Karte. */
  async _loadHeads(bookId, token) {
    this.heads = {};
    const saved = this._headSavedIds = new Set();
    this._headRestore(bookId);
    if (!bookId || !this.headAvailable()) return;
    try {
      const data = await fetchJson('/headline/' + bookId);
      if (token !== this._loadToken || !data.enabled) return;
      const next = {};
      for (const [pid, h] of Object.entries(data.pages || {})) next[pid] = _pick(h);
      // Während des Ladens gespeichert: die Antwort trägt noch den Stand davor.
      for (const pid of saved) if (this.heads[pid]) next[pid] = this.heads[pid];
      this.heads = next;
    } catch { /* Kopf ist Zutat, kein Inhalt */ }
  },

  /** Offene Eingaben über das Abräumen der Karte retten (Buch-/Ansichtswechsel
   *  nach einem gescheiterten Save) — einen Entwurf hat der Kopf nicht. Beim
   *  nächsten Laden des Buchs stehen sie wieder im Feld (`_headRestore`). */
  _headKeep() {
    const keys = this._headPendingKeys();
    if (!keys.length || this._loadedBookId == null) return;
    (this._headKept ||= {})[this._loadedBookId] = Object.fromEntries(keys.map(k => [k, this.headInputs[k]]));
  },

  /** Aufgehobene Eingabe ist inzwischen gespeichert. */
  _headUnkeep(key, val) {
    for (const [book, kept] of Object.entries(this._headKept || {})) {
      if (kept[key] === val) delete kept[key];
      if (!Object.keys(kept).length) delete this._headKept[book];
    }
  },

  _headRestore(bookId) {
    const kept = this._headKept?.[bookId];
    if (!kept) return;
    delete this._headKept[bookId];
    this.headInputs = { ...kept, ...this.headInputs };
  },

  headFieldList() { return HEADLINE_HEAD_FIELDS; },

  /** Vom Server bestätigter Stand. */
  headValue(pageId, feld) { return this.heads[String(pageId)]?.[feld] || ''; },

  _headKey(pageId, feld) { return `${pageId}|${feld}`; },

  /** Was das Feld zeigt: eigene, unbestätigte Eingabe vor dem Server-Stand. */
  headFieldValue(pageId, feld) {
    const v = this.headInputs?.[this._headKey(pageId, feld)];
    return v != null ? v : this.headValue(pageId, feld);
  },

  /** `@input`: Eingabe merken (je Feld ein Schlüssel — der Effekt der übrigen
   *  Felder bleibt still) und die Höhe nachziehen. */
  headInput(block, feld, el) {
    (this.headInputs ||= {})[this._headKey(block.pageId, feld)] = String(el?.value ?? '');
    if (el?.isConnected) this.headAutosize(el);
  },

  /** Ein Feld steht, wenn es gefüllt ist (auch mit offener Eingabe) — leer nur
   *  am aktiven Beitrag und nur für wer schreiben darf. */
  headFieldShown(block, feld) {
    if (!this.headAvailable()) return false;
    if (this.headFieldValue(block.pageId, feld)) return true;
    return this.activePageId === block.pageId && this._canEdit();
  },

  headShown(block) {
    return HEADLINE_HEAD_FIELDS.some(f => this.headFieldShown(block, f));
  },

  /** Höhe nach Inhalt, wo `field-sizing: content` fehlt (Firefox, ältere
   *  WebKit) — sonst schnitte die einzeilige Textarea einen mehrzeiligen Lead ab. */
  headAutosize(el) { autosizeTextarea(el); },

  /** Enter beendet Dachzeile und Titel (einzeilig); im Lead bleibt er Umbruch.
   *  Nicht während einer IME-Komposition — dort bestätigt Enter die Zeichenwahl. */
  headKeydown(feld, ev) {
    if (ev.key === 'Enter' && !isImeComposing(ev) && !HEADLINE_LONG_FIELDS.includes(feld)) {
      ev.preventDefault();
      ev.target.blur();
    }
  },

  /** Fokussiertes Kopf-Feld dieser Karte, dessen Eingabe noch nicht
   *  gespeichert ist (gespeichert wird erst beim Verlassen) — oder null. */
  _headPendingEl() {
    const el = document.activeElement;
    if (!el?.matches?.('.book-editor-head__field') || !this.$root?.contains?.(el)) return null;
    const { headPage, headField } = el.dataset || {};
    if (!headPage || !headField) return null;
    return String(el.value ?? '') !== this.headValue(headPage, headField) ? el : null;
  },

  /** Schlüssel (`pageId|feld`) der Eingaben, die vom Server-Stand abweichen. */
  _headPendingKeys() {
    return Object.entries(this.headInputs || {})
      .filter(([key, v]) => { const [pid, feld] = key.split('|'); return v !== this.headValue(pid, feld); })
      .map(([key]) => key);
  },

  /** Ungespeicherter Kopf (für `beforeunload` und die Update-Politik): das
   *  fokussierte Feld oder eine unbestätigte Eingabe irgendwo im Stream. */
  _headPending() {
    return !!this._headPendingEl() || this._headPendingKeys().length > 0 || Object.keys(this._headKept || {}).length > 0;
  },

  /** Cmd/Ctrl+S: ein offenes Kopf-Feld verlassen — sein `@blur` speichert über
   *  den regulären Weg (headSave) —, dazu alle übrigen offenen Eingaben
   *  (z.B. nach einem gescheiterten Save). true, wenn ein Feld offen war. */
  _headFlush() {
    const el = this._headPendingEl();
    if (el) el.blur();
    this._headSavePending({ skip: el });
    return !!el;
  },

  /** Alle offenen Eingaben speichern (Cmd+S, Buch-/Ansichtswechsel). `skip`:
   *  das gerade verlassene Feld — das speichert sein eigenes `@blur`. */
  async _headSavePending({ skip = null } = {}) {
    const jobs = [];
    for (const key of this._headPendingKeys()) {
      const [pid, feld] = key.split('|');
      const el = this.$root?.querySelector?.(`.book-editor-head__field[data-head-page="${pid}"][data-head-field="${feld}"]`) || null;
      if (skip && el === skip) continue;
      jobs.push(this.headSave({ pageId: pid }, feld, el || { value: this.headInputs[key] }));
    }
    await Promise.all(jobs);
  },

  async headSave(block, feld, el) {
    const pid = String(block.pageId);
    const key = this._headKey(pid, feld);
    const val = String(el?.value ?? '');
    // Wechsel läuft: `_headSavePending` hat die Eingabe schon verschickt; ein
    // Blur beim Abräumen darf sie nicht verwerfen.
    if (this._switching) return;
    if (!this._canEdit()) {
      // Ohne Schreibrecht (z.B. Rolle inzwischen Leser) geht nichts an den
      // Server — die Eingabe verwerfen und das Feld auf den Server-Stand, sonst
      // bliebe `_headPending()` für immer wahr (beforeunload, Update-Politik).
      if (this.headInputs) delete this.headInputs[key];
      if (el?.isConnected && el.value !== this.headValue(pid, feld)) {
        el.value = this.headValue(pid, feld);
        this.headAutosize?.(el);
      }
      return;
    }
    if (val === this.headValue(pid, feld)) {
      if (this.headInputs?.[key] === val) delete this.headInputs[key];
      return;
    }
    // Bis zur Bestätigung ist die Eingabe offen — auch, wenn sie nicht über
    // `@input` kam (Rechtschreib-Korrektur).
    (this.headInputs ||= {})[key] = val;
    try {
      const r = await sendJson(`/headline/page/${pid}`, 'PUT', { [feld]: val });
      // Der Server normalisiert (trimmt, faltet Umbrüche) — der bestätigte
      // Stand ist seine Antwort, nicht die Eingabe.
      this.heads = { ...this.heads, [pid]: _pick(r.headline) };
      this._headSavedIds?.add(pid);
      this._headUnkeep(key, val);
      // Während des PUT weitergetippt: die neuere Eingabe bleibt offen und
      // stehen, das nächste Verlassen speichert sie.
      if (this.headInputs[key] === val) {
        delete this.headInputs[key];
        if (el?.isConnected && el.value === val) { el.value = this.headValue(pid, feld); this.headAutosize(el); }
      }
      window.dispatchEvent(new CustomEvent(EVT.CARD_REFRESH, { detail: { name: 'titelwerkstatt' } }));
    } catch (e) {
      // Abschnitt gelöscht: kein weiterer Versuch kann gelingen, und die offene
      // Eingabe liesse `beforeunload` für immer warnen.
      if (e?.status === 404) {
        if (this.headInputs[key] === val) delete this.headInputs[key];
        this._headUnkeep(key, val);
      }
      // Sonst: Eingabe bleibt offen (`headInputs`) und im Feld: zurückgesetzt wäre der
      // getippte Text weg. Das nächste Verlassen, Cmd+S und der Buchwechsel
      // versuchen den Save erneut; bis dahin warnt `beforeunload`.
      const app = window.__app;
      app?.setStatus?.(app.t('headline.saveError'), true, 5000);
    }
  },
};
