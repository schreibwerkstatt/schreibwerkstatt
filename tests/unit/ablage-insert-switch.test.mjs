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
    editMode: true, focusActive: false, currentPage: { id: 10 }, canEdit: () => true,
    insertStashPassage: (e) => { inserted.push(e); return true; },
  };
  const c = factory({ host: 'notebook' });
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
  window.__bookEditorCard = { _canEdit: () => true, activePageId: 3, ablageInsertPassage: (e) => { inserted.push(e); return true; } };
  const c = factory({ host: 'bookEditor' });
  c.ablageHtml = async () => { nav.selectedBookId = 2; return '<p>Passage</p>'; };
  c.ablageMarkInserted = () => {};
  assert.equal(await c.ablageInsert({ id: 7 }), false);
  assert.equal(inserted.length, 0);
});
