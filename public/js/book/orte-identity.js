// Kennungswechsel in der Schauplatz-Karte: ein Volllauf der Komplettanalyse vergibt die
// `loc_id` neu, die Zeile (`row_id` = locations.id) bleibt. Nach jedem Neuladen des
// Katalogs zieht `_ortIdentitaetAbgleich` alles nach, was in der Karte über eine loc_id
// an einem Ort hängt: offenes Formular (samt Eingaben), Auswahl und Permalink,
// Merge-Auswahl, Koordinaten-Verlauf. Die Schreibanfragen schicken die Zeilen-ID als
// Vorbedingung mit (book/orte.js, Server: 409 LOCATION_CHANGED). In
// Alpine.data('orteCard') gespreadet. Gegenstück der Figuren: figuren-pflege.js.

import { rowIdMap, idRemap } from '../row-identity.js';
import { tLive } from '../i18n.js';

export function orteIdentityState() {
  return {
    ortIdentityNotice: '',   // Hinweis über der Liste: Ort des offenen Formulars ist weg
    _ortRowIds: null,        // rowIdMap des zuletzt gesehenen Katalogs
    _ortRowIdsBookId: null,
  };
}

const bookKey = () => String(Alpine.store('nav').selectedBookId ?? '');

export const orteIdentityMethods = {
  // Ausgangsstand: der Katalog steht oft schon, bevor die Karte ihn beobachtet.
  _merkeOrtRowIds() {
    this._ortRowIds = rowIdMap(Alpine.store('catalog').orte);
    this._ortRowIdsBookId = bookKey();
  },

  _ortIdentitaetAbgleich(orte) {
    const book = bookKey();
    const prev = this._ortRowIds;
    const sameBook = this._ortRowIdsBookId === book;
    this._ortRowIds = rowIdMap(orte);
    this._ortRowIdsBookId = book;
    // Leerer Katalog (Buchwechsel) setzt nur neu auf.
    if (!prev || !sameBook || !orte?.length) return;
    const diff = idRemap(prev, this._ortRowIds);
    if (!diff) return;
    const { remap, moved } = diff;
    const neu = (id) => (id != null && remap.has(id) ? remap.get(id) : id);

    this._remapOrtEdit(neu);
    if (neu(this.actionMenuTarget) !== this.actionMenuTarget) this.closeActionMenu();
    // Der Platzier-Modus nennt den Ort in seiner Leiste: beenden statt umhängen.
    if (neu(this.placingOrtId) !== this.placingOrtId) this.cancelPlaceOrt();
    this.highlightOrtId = neu(this.highlightOrtId);
    this.geocodingId = neu(this.geocodingId);
    if (this.mergePick.kind === 'ort' && !this.mergePick.busy) {
      const src = neu(this.mergePick.sourceId);
      if (src == null) this._resetMergePick();
      else { this.mergePick.sourceId = src; this.mergePick.targetId = neu(this.mergePick.targetId) ?? ''; }
    }
    const steps = (stack) => stack.map(items => items.map(s => ({ ...s, id: neu(s.id) }))
      .filter(s => s.id != null && s.id in this._ortRowIds)).filter(items => items.length);
    this._geoUndoStack = steps(this._geoUndoStack);
    this._geoRedoStack = steps(this._geoRedoStack);

    const ui = Alpine.store('catalogUi');
    const sel = neu(ui.selectedOrtId);
    if (sel !== ui.selectedOrtId) {
      if (sel != null) window.__app?._renameHashEntry?.('ort', ui.selectedOrtId, sel);
      ui.selectedOrtId = sel;
    }
    if (ui.szenenFilters?.ortId) ui.szenenFilters.ortId = neu(ui.szenenFilters.ortId) ?? '';
    if (!moved) return;
    this._unlocatedLatLng = {};
    this.loadPlotBacklinks('location');
  },

  // Formular samt Eingaben auf die neue Kennung seines Orts ziehen; ist der Ort weg,
  // schliessen und sagen, warum. Der gewählte Elternort wandert mit.
  _remapOrtEdit(neu) {
    const ed = this.ortEdit;
    if (!ed.mode) return;
    if (ed.mode === 'edit') {
      const id = neu(ed.id);
      if (id == null) {
        this.cancelOrtEdit();
        this.ortIdentityNotice = tLive('orte.identityGone');
        return;
      }
      ed.id = id;
    }
    for (const d of [ed.draft, ed.orig]) if (d.parent) d.parent = neu(d.parent) ?? '';
  },
};
