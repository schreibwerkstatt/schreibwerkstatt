// Kennungswechsel der Schauplätze (public/js/book/orte-identity.js): eine Komplett-
// analyse vergibt die loc_ids neu, die Zeile (row_id) bleibt. Offenes Formular,
// Auswahl und Karten-Verlauf müssen ihrer Zeile folgen — docs/schauplaetze.md.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rowIdMap, idRemap } from '../../public/js/row-identity.js';
import { orteIdentityMethods, orteIdentityState } from '../../public/js/book/orte-identity.js';
import { suggestParents } from '../../public/js/book/orte-parent-suggest.js';
import { orteAufraeumTreffer } from '../../public/js/book/orte-filter.js';
import { findOrtNameTwin } from '../../public/js/book/orte-edit.js';
import { closedOrtEdit } from '../../public/js/book/orte-edit.js';

const O = (id, row_id, extra = {}) => ({ id, row_id, name: id, ...extra });

test('idRemap: vertauscht, gelöscht, unverändert', () => {
  const prev = rowIdMap([O('ort_1', 10), O('ort_2', 20)]);
  assert.equal(idRemap(prev, rowIdMap([O('ort_1', 10), O('ort_2', 20), O('man_9', 9)])), null);
  const t = idRemap(prev, rowIdMap([O('ort_1', 20), O('ort_2', 10)]));
  assert.equal(t.moved, true);
  assert.equal(t.remap.get('ort_1'), 'ort_2');
  const d = idRemap(prev, rowIdMap([O('ort_2', 20)]));
  assert.equal(d.moved, false);
  assert.equal(d.remap.get('ort_1'), null);
});

let stores, renamed;
beforeEach(() => {
  renamed = [];
  stores = {
    nav: { selectedBookId: 7 },
    catalog: { orte: [O('ort_1', 10), O('ort_2', 20)] },
    catalogUi: { selectedOrtId: 'ort_1', szenenFilters: { ortId: 'ort_2' } },
  };
  globalThis.Alpine = { store: (n) => stores[n] };
  globalThis.window = { __app: { _renameHashEntry: (...a) => renamed.push(a) } };
});

function card(extra = {}) {
  const c = {
    ...orteIdentityState(), ...orteIdentityMethods,
    ortEdit: closedOrtEdit(), actionMenuTarget: null, highlightOrtId: null, placingOrtId: null,
    mergePick: { kind: null, sourceId: null, targetId: '', busy: false },
    _geoUndoStack: [], _geoRedoStack: [], _unlocatedLatLng: {},
    cancelOrtEdit() { this.ortEdit = closedOrtEdit(); },
    cancelPlaceOrt() { this.placingOrtId = null; },
    closeActionMenu() { this.actionMenuTarget = null; },
    _resetMergePick() { this.mergePick = { kind: null, sourceId: null, targetId: '', busy: false }; },
    loadPlotBacklinks() { this.backlinksGeladen = true; },
    ...extra,
  };
  c._merkeOrtRowIds();
  return c;
}
const SWAPPED = [O('ort_1', 20), O('ort_2', 10)];

test('offenes Formular folgt seinem Ort, die Eingabe bleibt', () => {
  const c = card();
  c.ortEdit = { ...closedOrtEdit(), mode: 'edit', id: 'ort_1', rowId: 10,
    draft: { name: 'Haus', parent: 'ort_2' }, orig: { name: 'x', parent: 'ort_2' } };
  c._geoUndoStack = [[{ id: 'ort_1', lat: 1, lng: 2 }], [{ id: 'weg', lat: 1, lng: 2 }]];
  c.placingOrtId = 'ort_1';
  c.mergePick = { kind: 'ort', sourceId: 'ort_1', targetId: 'ort_2', busy: false };
  c._ortIdentitaetAbgleich(SWAPPED);
  assert.equal(c.ortEdit.id, 'ort_2');
  assert.equal(c.ortEdit.draft.name, 'Haus');
  assert.equal(c.ortEdit.draft.parent, 'ort_1');
  assert.equal(c.ortEdit.orig.parent, 'ort_1');
  assert.equal(stores.catalogUi.selectedOrtId, 'ort_2');
  assert.equal(stores.catalogUi.szenenFilters.ortId, 'ort_1');
  assert.deepEqual(renamed, [['ort', 'ort_1', 'ort_2']]);
  assert.equal(c._geoUndoStack[0][0].id, 'ort_2');
  assert.equal(c.placingOrtId, null);
  assert.deepEqual([c.mergePick.sourceId, c.mergePick.targetId], ['ort_2', 'ort_1']);
  assert.equal(c.backlinksGeladen, true);
  assert.equal(c.ortIdentityNotice, '');
});

test('Ort weg: Formular zu mit Hinweis, Verlaufsschritt fällt', () => {
  const c = card();
  c.ortEdit = { ...closedOrtEdit(), mode: 'edit', id: 'ort_1', rowId: 10 };
  c._geoUndoStack = [[{ id: 'ort_1' }], [{ id: 'ort_1' }, { id: 'ort_2' }]];
  c._ortIdentitaetAbgleich([O('ort_1', 20)]);
  assert.equal(c.ortEdit.mode, null);
  assert.ok(c.ortIdentityNotice);
  assert.deepEqual(c._geoUndoStack, [[{ id: 'ort_1' }]]);
  assert.equal(stores.catalogUi.selectedOrtId, null);
});

test('Buchwechsel und leerer Katalog ziehen nichts um', () => {
  const c = card();
  c._ortIdentitaetAbgleich([]);
  assert.equal(stores.catalogUi.selectedOrtId, 'ort_1');
  const d = card();
  stores.nav.selectedBookId = 8;
  d._ortIdentitaetAbgleich(SWAPPED);
  assert.equal(stores.catalogUi.selectedOrtId, 'ort_1');
});

test('Verworfene Elternort-Vorschläge hängen an der Zeile, nicht an der loc_id', () => {
  const P = (id, row_id, name, typ) => ({ id, row_id, name, typ, parent: null, stale: false });
  const dismissed = new Set(['2>1']);
  const vor = [P('ort_1', 1, 'Olten', 'stadt'), P('ort_2', 2, 'Badi Olten', 'gebaeude')];
  const nach = [P('ort_2', 1, 'Olten', 'stadt'), P('ort_1', 2, 'Badi Olten', 'gebaeude')];
  assert.deepEqual(suggestParents(vor, dismissed), []);
  assert.deepEqual(suggestParents(nach, dismissed), []);
  assert.equal(suggestParents(nach, new Set()).length, 1);
});

test('Aufräum-Filter: ohne Szene, ohne Elternort, von mir geändert', () => {
  const orte = [O('a', 1), O('b', 2, { parent: 'a' }), O('c', 3, { manually_edited: true }), O('d', 4, { manually_created: true, parent: 'a' })];
  const szenen = [{ ort_ids: ['a'] }, { ort_ids: ['b'], stale: true }];
  const t = orteAufraeumTreffer(orte, szenen);
  assert.deepEqual([...t.ohneSzene], ['b', 'c', 'd'], 'verwaiste Szenen zählen nicht');
  assert.deepEqual([...t.ohneEltern], ['a', 'c']);
  assert.deepEqual([...t.vonMir], ['c', 'd']);
  assert.equal(orteAufraeumTreffer(orte, []).ohneSzene.size, 0, 'ohne Szenen im Buch sagt der Filter nichts');
});

test('Gleicher Name: findet Name und weitere Namen, nie sich selbst', () => {
  const orte = [O('a', 1, { name: 'Café Mira', aliases: ['Das  Mira'] }), O('b', 2, { name: 'Bar' })];
  assert.equal(findOrtNameTwin(orte, ' café mira ', null)?.id, 'a');
  assert.equal(findOrtNameTwin(orte, 'das mira', 'b')?.id, 'a');
  assert.equal(findOrtNameTwin(orte, 'Café Mira', 'a'), null);
  assert.equal(findOrtNameTwin(orte, '', null), null);
  // Schreibvarianten: zerlegter Umlaut, ß neben ss.
  assert.equal(findOrtNameTwin(orte, 'Café Mira'.normalize('NFD'), null)?.id, 'a');
  assert.equal(findOrtNameTwin([{ id: 'c', name: 'Bahnhofstrasse' }], 'Bahnhofstraße', null)?.id, 'c');
});
