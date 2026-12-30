// Bucheditor-Gliederung gegen den Seitenbaum (cards/book-editor/structure.js):
// gelöschte Abschnitte, Hinweis bei Strukturänderung, Warmhalten beim
// Wiederöffnen.

import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const nav = { selectedBookId: 1, pages: [], tree: [] };
globalThis.window = {
  Alpine: { store: () => nav },
  __app: { _treeBookId: 1, t: (k) => k, appConfirm: async () => true },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
};

const { structureSignature, navStructure, streamStructure, bookEditorStructureMethods } =
  await import('../../public/js/cards/book-editor/structure.js');

const pb = (id, extra = {}) => ({ kind: 'page', pageId: id, name: 'P' + id, chapterId: 10, dirty: false, saving: false, conflict: null, deleted: false, originalUpdatedAt: '2026-01-01T00:00:00Z', ...extra });

function setNav(pages, chapters = [{ id: 10, name: 'K', parent_id: null }]) {
  nav.pages = pages.map(([id, name, chapter_id, updated_at]) => ({ id, name, chapter_id, updated_at }));
  nav.tree = chapters.map((c) => ({ type: 'chapter', solo: false, ...c }));
}

function ctx(blocks) {
  const c = {
    ...bookEditorStructureMethods,
    blocks, loading: false, _switching: false, loadError: '', offlineSource: false,
    activePageId: null, saveQueue: [], conflictResolution: null, findMatches: [], findIndex: -1,
    _loadedBookId: 1, _chapters: [{ id: 10, name: 'K', parentId: null }], _structureComparable: true, structureStale: false, _navKeyAtLoad: null,
    _autosave: { clear() {} },
    _blockById(id) { return this.blocks.find((b) => b.pageId === id) || null; },
    loads: [], pulls: [],
    _load(id) { this.loads.push(id); },
    _restoreBlockDrafts() {}, _deactivateBlock() { this.activePageId = null; },
    async _pullRemoteBlock(id) { this.pulls.push(id); },
  };
  return c;
}

test('structureSignature: Reihenfolge, Name und Kapitel zählen', () => {
  const a = structureSignature([{ id: 1, name: 'A', chapterId: 10 }], [{ id: 10, name: 'K', parentId: null }]);
  assert.equal(a, structureSignature([{ id: '1', name: 'A', chapterId: '10' }], [{ id: 10, name: 'K', parentId: null }]));
  assert.notEqual(a, structureSignature([{ id: 1, name: 'B', chapterId: 10 }], [{ id: 10, name: 'K', parentId: null }]));
  setNav([[1, 'P1', 10]]);
  const s = navStructure(nav);
  assert.deepEqual(s.pages, [{ id: 1, name: 'P1', chapterId: 10 }]);
  assert.deepEqual(streamStructure([pb(1)], [{ id: 10, name: 'K', parentId: null }]).pages, s.pages);
});

test('Baum unverändert → kein Hinweis; neuer Abschnitt im Baum → Hinweis', () => {
  const c = ctx([pb(1), pb(2)]);
  setNav([[1, 'P1', 10], [2, 'P2', 10]]);
  c._checkStructure();
  assert.equal(c.structureStale, false);
  setNav([[1, 'P1', 10], [2, 'P2', 10]].map((x) => x));
  c._checkStructure();
  assert.equal(c.structureStale, false);
  setNav([[1, 'P1', 10], [3, 'Neu', 10], [2, 'P2', 10]]);
  c._checkStructure();
  assert.equal(c.structureStale, true);
});

test('Gelöscht (Signal): unveränderter Block fällt weg, bearbeiteter bleibt als «anderswo gelöscht»', () => {
  const c = ctx([pb(1), pb(2, { dirty: true }), pb(3)]);
  c.saveQueue = [2];
  c._onPageGone(1);
  c._onPageGone(2);
  assert.deepEqual(c.blocks.map((b) => b.pageId), [2, 3]);
  assert.equal(c.blocks[0].deleted, true);
  assert.deepEqual(c.saveQueue, [], 'nicht mehr gespeichert');
});

test('Fehlt nur im Baum (Baum hinkt nach) → nichts entfernt, kein Hinweis beim Laden', () => {
  const c = ctx([pb(1), pb(2), pb(3)]);
  setNav([[1, 'P1', 10], [2, 'P2', 10]]);
  c._checkStructure();
  assert.equal(c.blocks.length, 3, 'frisch geladener Abschnitt bleibt');
  assert.equal(c.structureStale, false, 'Baum beim Laden ist Ausgangsstand');
  setNav([[1, 'P1', 10], [2, 'P2', 10], [3, 'P3', 10]]);
  c._checkStructure();
  assert.equal(c.structureStale, false, 'Baum holt auf → gleich dem Stream');
});

test('Baum eines anderen Buchs oder leer → kein Vergleich, nichts entfernt', () => {
  const c = ctx([pb(1)]);
  setNav([]);
  c._checkStructure();
  assert.equal(c.blocks.length, 1);
  setNav([[9, 'X', 10]]);
  window.__app._treeBookId = 2;
  try {
    c._checkStructure();
    assert.equal(c.blocks.length, 1);
    assert.equal(c.structureStale, false);
  } finally {
    window.__app._treeBookId = 1;
  }
});

test('Verwerfen am gelöschten Block räumt Block und Entwurf', async () => {
  const c = ctx([pb(5, { dirty: true, deleted: true })]);
  await c.discardDeletedBlock(c.blocks[0]);
  assert.equal(c.blocks.length, 0);
});

test('Wiederöffnen: gleiches Buch bleibt warm und zieht nur neuere Abschnitte nach; anderes Buch lädt', async () => {
  const c = ctx([pb(1), pb(2), pb(3, { dirty: true })]);
  setNav([[1, 'P1', 10, '2026-01-01T00:00:00Z'], [2, 'P2', 10, '2026-02-01T00:00:00Z'], [3, 'P3', 10, '2026-03-01T00:00:00Z']]);
  await c._open(1);
  assert.deepEqual(c.loads, [], 'kein Neuaufbau');
  assert.deepEqual(c.pulls, [2], 'nur der neuere, unbearbeitete Abschnitt');
  await c._open(2);
  assert.deepEqual(c.loads, [2]);
});

test('Wiederöffnen nach Offline-Kopie oder Ladefehler → regulär laden', async () => {
  const c = ctx([pb(1)]);
  c.offlineSource = true;
  await c._open(1);
  assert.deepEqual(c.loads, [1]);
});
