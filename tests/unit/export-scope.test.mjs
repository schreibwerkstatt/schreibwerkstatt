// Umfang der Export-Karten (cards/export-card-base.js#exportScopeSlice): was
// gewählt ist, wird exportiert — nie still etwas anderes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 7, tree: [], pages: [] };
globalThis.window = { addEventListener() {}, removeEventListener() {}, __app: { t: (k) => k, currentPage: null } };
globalThis.Alpine = { store: () => nav };
const { exportScopeSlice } = await import('../../public/js/cards/export-card-base.js');
const { exportMethods } = await import('../../public/js/book/export.js');

test('Kapitel gewählt, aber keines vorhanden: nicht still das ganze Buch', () => {
  const c = { ...exportScopeSlice(), exportScope: 'chapter', exportChapterId: null };
  assert.equal(c._exportEntity(), null);
  c.exportScope = 'page';
  assert.equal(c._exportEntity(), null);
});

test('Buchwechsel: Kapitel und Abschnitt des alten Buchs fallen, die Leseprobe bleibt', () => {
  const c = { ...exportScopeSlice({ leseprobe: true }), exportScope: 'chapter', exportChapterId: 5, exportPageId: 9 };
  c._resetExportScope();
  assert.deepEqual([c.exportScope, c.exportChapterId, c.exportPageId], ['book', null, null]);
  c.exportScope = 'leseprobe';
  c._resetExportScope();
  assert.equal(c.exportScope, 'leseprobe');
});

test('Text-Export ohne Ziel: Meldung statt nichts', async () => {
  const c = { ...exportScopeSlice(), ...exportMethods, exportScope: 'chapter', exportChapterId: null, bookExportLoading: null, bookExportError: '' };
  await c.bookExport('md');
  assert.equal(c.bookExportError, 'export.error.scopeMissing');
});

test('Export wartet auf ungesendete Entwürfe', async () => {
  const order = [];
  window.__app.settleDrafts = async () => { order.push('drafts'); };
  globalThis.fetch = async () => { order.push('fetch'); return { ok: false, status: 500, json: async () => ({}) }; };
  const c = { ...exportScopeSlice(), ...exportMethods, bookExportLoading: null, bookExportError: '' };
  await c.bookExport('md');
  assert.deepEqual(order, ['drafts', 'fetch']);
});
