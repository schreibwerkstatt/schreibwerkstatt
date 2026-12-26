// Nächster/voriger Abschnitt per Tastatur (public/js/editor/section-nav.js).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { body: {}, querySelector: () => globalThis.__dialog || null };
const { sectionNavMethods } = await import('../../public/js/editor/section-nav.js');

const ev = (key, over = {}) => ({
  key, target: globalThis.document.body, prevented: false,
  preventDefault() { this.prevented = true; }, ...over,
});
// Kapitel 2 ist zugeklappt, Kapitel 3 leer: beides darf die Reihenfolge nicht ändern.
const root = (id, over = {}) => ({
  ...sectionNavMethods,
  $store: { nav: { tree: [
    { id: 1, open: true, pages: [{ id: 11 }, { id: 12 }] },
    { id: 3, open: true, pages: [] },
    { id: 2, open: false, pages: [{ id: 21 }] },
  ] } },
  showEditorCard: true, currentPage: { id }, editMode: false, focusActive: false,
  went: [], selectPage(p) { this.went.push(p.id); }, ...over,
});
const press = (r, e) => { r.handleSectionNavHotkey(e); return r.went; };

test('J/K und Alt+Bild gehen über Kapitelgrenzen', () => {
  assert.deepEqual(press(root(12), ev('j')), [21]);
  assert.deepEqual(press(root(21), ev('k')), [12]);
  assert.deepEqual(press(root(12), ev('PageDown', { altKey: true })), [21]);
  assert.deepEqual(press(root(12), ev('PageUp', { altKey: true })), [11]);
});
test('am Rand des Buchs passiert nichts', () => {
  assert.deepEqual(press(root(21), ev('j')), []);
  assert.deepEqual(press(root(11), ev('k')), []);
});
test('beim Bearbeiten nur Alt+Bild; J/K bleiben Text', () => {
  const r = root(11, { editMode: true });
  const j = ev('j');
  assert.deepEqual(press(r, j), []);
  assert.equal(j.prevented, false);
  assert.deepEqual(press(r, ev('PageDown', { altKey: true, target: { isContentEditable: true } })), [12]);
});
test('nicht im Eingabefeld, mit anderem Modifier, im Fokus-Editor, hinter Dialog, ohne Notebook-Karte', () => {
  assert.deepEqual(press(root(11), ev('j', { target: { tagName: 'INPUT', type: 'text' } })), []);
  assert.deepEqual(press(root(11), ev('j', { altKey: true })), []); // Lektorat-Befunde
  assert.deepEqual(press(root(11), ev('j', { ctrlKey: true })), []);
  assert.deepEqual(press(root(11), ev('PageDown')), []);
  assert.deepEqual(press(root(11, { focusActive: true }), ev('PageDown', { altKey: true })), []);
  assert.deepEqual(press(root(11, { showEditorCard: false }), ev('j')), []);
  globalThis.__dialog = {};
  try { assert.deepEqual(press(root(11), ev('j')), []); } finally { globalThis.__dialog = null; }
});
test('gehaltene Taste blättert nicht weiter', () => {
  const e = ev('j', { repeat: true });
  assert.deepEqual(press(root(11), e), []);
  assert.equal(e.prevented, true);
});
test('Tagebuch: nach Datum über diaryGo', () => {
  const steps = [];
  assert.deepEqual(press(root(11, { isTagebuch: () => true, diaryGo: (d) => steps.push(d) }), ev('k')), []);
  assert.deepEqual(steps, [-1]);
});
