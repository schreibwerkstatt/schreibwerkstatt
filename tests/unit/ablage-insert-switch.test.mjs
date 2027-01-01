// Ablage einfügen (public/js/cards/ablage-card.js#ablageInsert): das HTML der
// Passage kommt per Fetch. Wechselt währenddessen das Buch (oder im Notebook der
// Abschnitt), landet die Passage NICHT im neuen Ziel.
import test from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
let factory = null;
globalThis.window = {
  Alpine: { data: (_name, f) => { factory = f; }, store: (n) => (n === 'nav' ? nav : null) },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
};
const { registerAblageCard } = await import('../../public/js/cards/ablage-card.js');
registerAblageCard();

function notebookList({ onFetch }) {
  const inserted = [];
  window.__app = {
    showEditorCard: true, editMode: true, focusActive: false, currentPage: { id: 10 }, canEdit: () => true,
    insertStashPassage: (e) => { inserted.push(e); return true; },
  };
  const c = factory();
  c.ablageHtml = async () => { onFetch(); return '<p>Passage</p>'; };
  c.ablageMarkInserted = () => {};
  return { c, inserted };
}

test('Notebook: Buchwechsel während des HTML-Fetch → nichts eingefügt', async () => {
  nav.selectedBookId = 1;
  const { c, inserted } = notebookList({ onFetch: () => { nav.selectedBookId = 2; } });
  assert.equal(await c.ablageInsert({ id: 7 }), false);
  assert.equal(inserted.length, 0);
});

test('Notebook: Abschnittswechsel während des HTML-Fetch → nichts eingefügt', async () => {
  nav.selectedBookId = 1;
  const { c, inserted } = notebookList({ onFetch: () => { window.__app.currentPage = { id: 11 }; } });
  assert.equal(await c.ablageInsert({ id: 7 }), false);
  assert.equal(inserted.length, 0);
});

test('Notebook: ohne Wechsel wird eingefügt', async () => {
  nav.selectedBookId = 1;
  const { c, inserted } = notebookList({ onFetch: () => {} });
  assert.equal(await c.ablageInsert({ id: 7 }), true);
  assert.equal(inserted.length, 1);
});

test('Bucheditor: Buchwechsel während des HTML-Fetch → nichts eingefügt', async () => {
  nav.selectedBookId = 1;
  const inserted = [];
  window.__app = { showBookEditorCard: true, canEdit: () => true };
  window.__bookEditorCard = { _canEdit: () => true, activePageId: 3, ablageInsertPassage: (e) => { inserted.push(e); return true; } };
  const c = factory();
  c.ablageHtml = async () => { nav.selectedBookId = 2; return '<p>Passage</p>'; };
  c.ablageMarkInserted = () => {};
  assert.equal(await c.ablageInsert({ id: 7 }), false);
  assert.equal(inserted.length, 0);
});

function deletingList(app) {
  const { c } = notebookList({ onFetch: () => {} });
  Object.assign(window.__app, { originalHtml: 'alt', editSaving: false, ...app });
  const removed = [];
  c._ablageRemove = async (e, o) => { removed.push([e.id, o.toPageId, o.bookId]); return true; };
  return { c, removed };
}

test('Einfügen und löschen: gelöscht wird erst nach erfolgreichem Speichern', async () => {
  nav.selectedBookId = 1;
  const { c, removed } = deletingList({ quickSave: async () => true });
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(removed, [[7, null, 1]]);
});

test('Einfügen und löschen: scheitert das Speichern, bleibt die Passage in der Ablage', async () => {
  nav.selectedBookId = 1;
  const { c, removed } = deletingList({ quickSave: async () => {} });
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(removed, []);
});

test('Einfügen und löschen: ein laufendes Speichern trägt die Einfügung noch nicht', async () => {
  nav.selectedBookId = 1;
  const { c, removed } = deletingList({ editSaving: true, quickSave: async () => {} });
  setTimeout(() => { window.__app.originalHtml = 'zwischenstand'; window.__app.editSaving = false; }, 20);
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(removed, []);
});

// Ein stilles Zusammenführen hebt `originalHtml` schon VOR dem PUT auf den
// Server-Stand: eine geänderte Basis heisst nicht «gespeichert».
test('Einfügen und löschen: Basis zusammengeführt, PUT gescheitert → Passage bleibt', async () => {
  nav.selectedBookId = 1;
  const { c, removed } = deletingList({ quickSave: async () => { window.__app.originalHtml = 'gemergt'; } });
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(removed, []);
});

test('Einfügen und löschen: Buchwechsel während des Speicherns löscht nichts', async () => {
  nav.selectedBookId = 1;
  const { c, removed } = deletingList({ quickSave: async () => { nav.selectedBookId = 2; return true; } });
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(removed, []);
  nav.selectedBookId = 1;
});

test('Bucheditor: gelöscht wird nur, wenn _saveBlock «gespeichert» meldet', async () => {
  nav.selectedBookId = 1;
  for (const [saved, want] of [[true, [7]], [undefined, []]]) {
    const block = { originalHtml: 'alt' };
    window.__app = { showBookEditorCard: true, canEdit: () => true };
    window.__bookEditorCard = {
      _canEdit: () => true, activePageId: 3, ablageInsertPassage: () => true, _blockById: () => block,
      _saveBlock: async () => { block.originalHtml = 'gemergt'; return saved; },
    };
    const c = factory();
    c.ablageHtml = async () => '<p>Passage</p>';
    c.ablageMarkInserted = () => {};
    const removed = [];
    c._ablageRemove = async (e) => { removed.push(e.id); return true; };
    await c.ablageInsertAndDelete({ id: 7 });
    assert.deepEqual(removed, want);
  }
});

test('Bucheditor: gespeichert wird der Abschnitt, in den eingefügt wurde', async () => {
  nav.selectedBookId = 1;
  const saved = [];
  window.__app = { showBookEditorCard: true, canEdit: () => true };
  window.__bookEditorCard = {
    _canEdit: () => true, activePageId: 3, ablageInsertPassage: () => true,
    _blockById: (id) => ({ id, originalHtml: 'alt' }),
    _saveBlock: async (b) => { saved.push(b.id); return true; },
  };
  const c = factory();
  c.ablageHtml = async () => { window.__bookEditorCard.activePageId = 4; return '<p>Passage</p>'; };
  c.ablageMarkInserted = () => {};
  c._ablageRemove = async () => true;
  await c.ablageInsertAndDelete({ id: 7 });
  assert.deepEqual(saved, [4]);
});
