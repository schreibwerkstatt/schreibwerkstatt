// Elternort-Vorschläge der Orte-Karte: über der Liste und unter der Geo-Karte
// (dasselbe Fragment, partials/orte-parents.html).
// Gespreadet über orteMapMethods (orte-map.js) in Alpine.data('orteCard').
//
// Die Regeln stehen pure in orte-parent-suggest.js. Hier: Liste für das Template,
// Übernehmen (einzeln/alle) über die Pflege-Route und Verwerfen. Verworfene Paare
// liegen je Buch in localStorage — ein Vorschlag, den der Autor abgelehnt hat,
// kommt nicht bei jedem Öffnen wieder.
//
// Warum auch auf der Karte: ein Unterort ohne eigene Position erbt die seines
// Elternorts (gestrichelter Pin), und ein Raum in einem Gebäude gehört nicht als
// eigener Pin auf die Ortsmitte. Auf Prod hatte kein einziger Ort einen Elternort.

import { suggestParents, parentPairKey } from './orte-parent-suggest.js';
import { lsGet, lsSet } from '../safe-storage.js';
import { trackUsageEvent } from '../usage-event.js';

const DISMISS_PREFIX = 'orte.parentDismissedRows.';
// Verworfene Paare je Buch (Modul-Cache: ein Lesen aus der Liste darf keinen
// reaktiven Schreibzugriff auslösen).
const dismissedByBook = new Map();

function dismissedSet(bookId) {
  if (!dismissedByBook.has(bookId)) {
    let arr = [];
    try { arr = JSON.parse(lsGet(DISMISS_PREFIX + bookId) || '[]'); } catch { arr = []; }
    dismissedByBook.set(bookId, new Set(Array.isArray(arr) ? arr.map(String) : []));
  }
  return dismissedByBook.get(bookId);
}

export const orteMapParentMethods = {
  // [{ id, parentId, via }] — memoisiert auf Katalog, Koordinaten-/Herkunfts-
  // Änderungen (`_geoRev`) und Verwerfen.
  orteParentSuggestions() {
    const orte = window.__app.$store.catalog.orte;
    const bookId = Alpine.store('nav').selectedBookId;
    return this._memo('orteParentSuggestions', [orte, this._geoRev, this._parentDismissRev, bookId],
      () => (bookId ? suggestParents(orte, dismissedSet(bookId)) : []));
  },

  async acceptParentSuggestion(s) {
    if (this.parentSuggestBusy) return;
    trackUsageEvent('orte.map', { action: 'parent-accept' });
    await this._applyParentSuggestions(this._parentPairs([s]));
  },

  async acceptAllParentSuggestions() {
    if (this.parentSuggestBusy) return;
    const app = window.__app;
    const list = this.orteParentSuggestions();
    if (!list.length) return;
    const pairs = this._parentPairs(list); // Zeilen-IDs von vor der Rückfrage
    const ok = await app.appConfirm({
      message: app.t('orte.map.parents.acceptAllConfirm', { n: list.length }),
      confirmLabel: app.t('orte.map.parents.acceptAll'),
    });
    if (!ok) return;
    trackUsageEvent('orte.map', { action: 'parent-accept', total: list.length });
    await this._applyParentSuggestions(pairs);
  },

  _parentPairs(list) {
    const byId = window.__app.orteById;
    return list.map(s => ({ id: s.id, parentId: s.parentId, rowId: byId.get(s.id)?.row_id, parentRowId: byId.get(s.parentId)?.row_id }));
  },

  async _applyParentSuggestions(pairs) {
    const app = window.__app;
    this.parentSuggestBusy = true;
    try {
      const n = await app.setOrtParents(pairs);
      this.setOrteMapStatus(app.tn('orte.map.parents.accepted', n));
    } catch (e) {
      console.error('[parents]', e);
      this.setOrteMapStatus(app.ortEditErrorText(e));
    } finally {
      this.parentSuggestBusy = false;
    }
  },

  dismissParentSuggestion(s) {
    const bookId = Alpine.store('nav').selectedBookId;
    const byId = window.__app.orteById;
    const child = byId.get(s.id), parent = byId.get(s.parentId);
    if (!bookId || !child || !parent) return;
    const set = dismissedSet(bookId);
    set.add(parentPairKey(child, parent));
    lsSet(DISMISS_PREFIX + bookId, JSON.stringify([...set]));
    this._parentDismissRev++;
    trackUsageEvent('orte.map', { action: 'parent-dismiss' });
  },
};
