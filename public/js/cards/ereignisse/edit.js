// Ereignis bearbeiten — gespreadet in ../ereignisse-card.js. Muster:
// book/figuren-pflege.js (Steckbrief).
//
// Ereignis-granular über PATCH /figures/zeitstrahl/:book_id/:event_id
// (db/zeitstrahl-patch.js). Der Server setzt dabei die geänderten Felder in
// `manual_fields` — die Komplettanalyse lässt genau diese stehen und legt kein
// KI-Doppel daneben (Abzeichen «Manuell bearbeitet» in der Liste). Bearbeitbar
// sind nur Ereignisse mit `id`, also Zeilen des konsolidierten Zeitstrahls; der
// Figuren-Fallback eines unkonsolidierten Buchs steht in keiner Zeile.
//
// Kein `get x()` in diesem gespreadeten Modul (Spread-Getter-Falle).
import { SUBTYP_ICON } from './subtyp.js';
import { eventDateInput, eventWording } from './date.js';
import { eventGroupKey } from './model.js';
import { sendJson, fetchJson } from '../../utils.js';
import { tFetchError, tLive } from '../../i18n.js';


// Bearbeitbare Felder in Formular-Reihenfolge. Längen deckungsgleich mit
// db/zeitstrahl-patch.js#TEXT_FIELDS. `spell`: LanguageTool auf Prosa
// (public/CLAUDE.md); das Datum ist keine Prosa. `area`: mehrzeilig. `datum` ist
// das Datum selbst, `datum_label` der Wortlaut im Text: bei einem abgeleiteten
// Jahr («Cuxhaven» → ca. 07.2005) sagen beide Verschiedenes.
export const EVENT_EDIT_FIELDS = [
  { key: 'ereignis', max: 1000, spell: true },
  { key: 'datum', max: 100, hint: 'events.edit.datumHint' },
  { key: 'datum_label', max: 100, hint: 'events.edit.wortlautHint' },
  { key: 'typ', options: 'typ' },
  { key: 'subtyp', options: 'subtyp' },
  { key: 'bedeutung', max: 2000, spell: true, area: true },
];

export const EVENT_TYPEN = ['persoenlich', 'extern'];

const _norm = (v) => (v == null ? '' : String(v).trim());

// Formularwert eines Felds am Ereignis.
function _current(ev, key, t) {
  if (key === 'datum') return eventDateInput(ev, t);
  if (key === 'datum_label') return eventWording(ev);
  return ev?.[key] ?? '';
}

/** Pure: Entwurf eines Ereignisses beim Öffnen des Formulars. */
export function eventEditDraft(ev, t = tLive) {
  return Object.fromEntries(EVENT_EDIT_FIELDS.map(d => [d.key, _current(ev, d.key, t)]));
}

/** Pure: geänderte Felder zwischen Ereignis und Entwurf ({ key: wert|null }).
 *  Ohne eigenen Wortlaut führt das Label das Datum mit — sonst stünde nach einer
 *  Korrektur auf 1986 weiter «1985» darin. */
export function eventEditDiff(ev, draft, t = tLive) {
  const out = {};
  for (const d of EVENT_EDIT_FIELDS) {
    const next = _norm(draft?.[d.key]);
    if (next !== _norm(_current(ev, d.key, t))) out[d.key] = next || null;
  }
  if (('datum' in out || 'datum_label' in out) && !_norm(draft?.datum_label)) {
    out.datum_label = _norm(draft?.datum) || null;
  }
  return out;
}

export const ereignisEditMethods = {
  eventEditFields() { return EVENT_EDIT_FIELDS; },

  // Geschützte Felder als lesbare Liste fürs Abzeichen («Ereignis, Datum»). `datum_label`
  // steht für Datum und Wortlaut, sie sind gemeinsam geschützt.
  eventManualLabel(ev) {
    return (ev?.manual_fields || []).flatMap(k => (k === 'datum_label' ? ['datum', k] : k)).map(k => tLive('events.edit.field.' + k)).join(', ');
  },

  // Optionen der Schlüssel-Felder (Combobox). Wert = Persistenz-Key.
  eventEditOptions(kind) {
    if (kind === 'typ') return EVENT_TYPEN.map(k => ({ value: k, label: tLive('events.edit.typ.' + k) }));
    return Object.keys(SUBTYP_ICON).map(k => ({ value: k, label: tLive('events.subtyp.' + k) }));
  },

  startEventEdit(ev) {
    if (ev?.id == null) return;
    this.eventEditId = ev.id;
    this.eventEditDraft = eventEditDraft(ev);
    // Stand beim Öffnen: lädt die Liste währenddessen neu (zweiter Tab), gälte dessen
    // Änderung sonst als eigene Eingabe und würde beim Speichern zurückgesetzt.
    this.eventEditOrig = { ...ev };
    this.eventEditKnownIds = (Alpine.store('catalog').globalZeitstrahl || []).map(e => e.id);
    this.eventEditError = '';
    this.eventEditMessage = '';
  },

  // Titel-/Text-Klick und Stift (DESIGN.md «Listen-Anriss»): ein offenes Formular
  // eines anderen Ereignisses wird vorher gespeichert, nie still verworfen.
  async openEventEdit(ev) {
    if (ev?.id == null || this.eventEditId === ev.id) return;
    if (this.eventEditId != null) {
      const openId = this.eventEditId;
      const prev = (Alpine.store('catalog').globalZeitstrahl || []).find(e => e.id === openId) || this._rehookEventEdit();
      if (prev) await this.commitEventEdit(prev);
      else this.dropGoneEventEdit();
      if (this.eventEditId === (prev?.id ?? openId)) return;
    }
    this.startEventEdit(ev);
  },

  // Die Komplettanalyse legt den Zeitstrahl neu an: dasselbe Ereignis trägt danach
  // eine andere ID. Das Formular samt Eingaben zieht auf die neue Zeile um.
  _rehookEventEdit() {
    const orig = this.eventEditOrig;
    if (!orig) return null;
    const list = (Alpine.store('catalog').globalZeitstrahl || []).filter(e => e.id != null);
    // Über den Text allein nur, wenn er eindeutig ist und die Zeile seit dem Öffnen
    // neu ist: ein gleich lautendes Ereignis daneben bekäme sonst fremde Eingaben.
    const sameText = list.filter(e => _norm(e.ereignis) === _norm(orig.ereignis) && !this.eventEditKnownIds.includes(e.id));
    const hit = list.find(e => eventGroupKey(e) === eventGroupKey(orig))
      || (sameText.length === 1 ? sameText[0] : null);
    if (hit) this.eventEditId = hit.id;
    return hit || null;
  },

  // Für x-unsaved: nach dem Umzug gälte sonst der angefangene Entwurf als Ausgangsstand.
  eventEditDirty() {
    return this.eventEditId != null && !!this.eventEditOrig
      && Object.keys(eventEditDiff(this.eventEditOrig, this.eventEditDraft)).length > 0;
  },

  // Das Ereignis im offenen Formular ist weg (Analyse, zweiter Tab).
  dropGoneEventEdit() {
    if (this._rehookEventEdit()) return;
    this.cancelEventEdit();
    this._flashMessage(tLive('events.edit.gone'), true);
  },

  cancelEventEdit() {
    this.eventEditId = null;
    this.eventEditOrig = null;
    this.eventEditDraft = {};
    this.eventEditError = '';
  },

  // Klick daneben (Inline-Edit, public/CLAUDE.md «Edit-Formulare»): nur wenn noch
  // dasselbe Ereignis offen ist und kein Request läuft; ein leerer Pflichttext
  // verwirft den Entwurf statt einen Fehler zu zeigen.
  async commitEventEdit(ev) {
    if (this.eventEditId !== ev?.id || this.eventEditBusy) return;
    if (!_norm(this.eventEditDraft?.ereignis)) { this.cancelEventEdit(); return; }
    await this.saveEventEdit(ev);
  },

  async saveEventEdit(ev) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.eventEditBusy || this.eventEditId !== ev?.id) return;
    const fields = eventEditDiff(this.eventEditOrig || ev, this.eventEditDraft);
    if (!Object.keys(fields).length) { this.cancelEventEdit(); return; }
    if ('ereignis' in fields && !fields.ereignis) { this.eventEditError = tLive('events.edit.textRequired'); return; }
    this.eventEditBusy = true;
    this.eventEditError = '';
    try {
      await sendJson(`/figures/zeitstrahl/${encodeURIComponent(bookId)}/${encodeURIComponent(ev.id)}`, 'PATCH', { fields });
      if (String(Alpine.store('nav').selectedBookId) !== String(bookId)) return;
      // Nur schliessen, was noch offen ist: ein Klick auf «Bearbeiten» einer
      // anderen Zeile hat während des Requests schon deren Formular geöffnet.
      if (this.eventEditId === ev.id) this.cancelEventEdit();
      this._flashMessage(tLive('events.edit.saved'));
      await window.__app._reloadZeitstrahl();
    } catch (e) {
      console.error('[saveEventEdit]', e);
      this.eventEditError = tFetchError(e);
    } finally {
      this.eventEditBusy = false;
    }
  },

  // Bearbeitung verwerfen (nur «Manuell bearbeitet»): die Zeile gehört wieder der
  // Komplettanalyse. Bis zum nächsten Lauf bleibt der Text stehen; der Lauf
  // ersetzt ihn durch seinen Stand oder lässt das Ereignis weg, wenn die Stelle
  // nicht mehr im Text steht.
  async resetEventEdit(ev) {
    if (ev?.id == null || !ev.manually_edited) return;
    const app = window.__app;
    if (!(await app.appConfirm({ message: tLive('events.reset.confirm', { name: ev.ereignis }), confirmLabel: tLive('events.reset.action') }))) return;
    await this._eventMutation(ev, 'reset', 'POST', 'events.reset.done');
  },

  // Löschen nur für vom Autor bearbeitete Ereignisse — ein KI-Ereignis käme mit
  // der nächsten Analyse zurück.
  async deleteEvent(ev) {
    if (ev?.id == null || !ev.manually_edited) return;
    const app = window.__app;
    if (!(await app.appConfirm({ message: tLive('events.delete.confirm', { name: ev.ereignis }), danger: true, confirmLabel: tLive('common.delete') }))) return;
    await this._eventMutation(ev, '', 'DELETE', 'events.delete.done');
  },

  async _eventMutation(ev, suffix, method, doneKey) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || this.eventEditBusy) return;
    this.eventEditBusy = true;
    try {
      const url = `/figures/zeitstrahl/${encodeURIComponent(bookId)}/${encodeURIComponent(ev.id)}${suffix ? '/' + suffix : ''}`;
      await fetchJson(url, { method });
      if (String(Alpine.store('nav').selectedBookId) !== String(bookId)) return;
      if (this.eventEditId === ev.id) this.cancelEventEdit();
      this._flashMessage(tLive(doneKey));
      await window.__app._reloadZeitstrahl();
    } catch (e) {
      console.error('[eventMutation]', e);
      this._flashMessage(tFetchError(e), true);
    } finally {
      this.eventEditBusy = false;
    }
  },
};
