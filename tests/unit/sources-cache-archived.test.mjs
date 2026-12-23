// Archivierte Quellen im Notebook-Editor: archivieren blendet eine Quelle aus
// dem Einfuegen aus, ihre Belege im Text bleiben aber gueltig. Der geteilte
// Cache (source-cache.js) holt darum auch Archiviertes — sonst meldet das
// Popover der Leseansicht den Beleg als «Quelle fehlt». Der Beleg-Picker
// filtert selbst; nur die Quelle des gerade bearbeiteten Chips bleibt drin.

import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k };
window.Alpine = { store: () => ({ selectedBookId: 5 }) };
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
window.dispatchEvent = () => {};

test('Cache laedt archivierte Quellen mit', async () => {
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return { ok: true, status: 200, json: async () => [] }; };
  const { loadBookSources } = await import('../../public/js/sources/source-cache.js');
  await loadBookSources(5);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /[?&]archived=1(&|$)/);
});

test('Beleg-Picker: Archiviertes faellt raus, ausser die Quelle des bearbeiteten Chips', async () => {
  const { citeMethods: editorCiteMethods } = await import('../../public/js/editor/notebook/toolbar/cite.js');
  const srcs = [
    { id: 1, title: 'Aktiv', authors: [], archived: 0 },
    { id: 2, title: 'Alt', authors: [], archived: 1 },
  ];
  const ctx = { ...editorCiteMethods, citeSources: srcs, citeQuery: '', citeIdx: 0, _citeEditEl: null };
  ctx._recomputeCiteHits();
  assert.deepEqual(ctx.citeHits.map(h => h.id), [1]);
  ctx._citeEditEl = { getAttribute: () => '2' };
  ctx._recomputeCiteHits();
  assert.deepEqual(ctx.citeHits.map(h => h.id), [2, 1]);
});
