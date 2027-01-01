// Ablage von überall: Lage des Panels, Ziel von «Einfügen», wo die Ablage aufgeht
// (public/js/ablage/ablage-panel.js, ablage-field.js; docs/ablage.md).
import test from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
let factory = null;
globalThis.window = {
  Alpine: { data: (_n, f) => { factory = f; }, store: (n) => (n === 'nav' ? nav : null) },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
};
const { panelRight, ablagePanelMethods } = await import('../../public/js/ablage/ablage-panel.js');
const { noteFocus, insertIntoField } = await import('../../public/js/ablage/ablage-field.js');
const { registerAblageCard } = await import('../../public/js/cards/ablage-card.js');
registerAblageCard();

const field = (o = {}) => ({
  tagName: 'TEXTAREA', isConnected: true, disabled: false, readOnly: false, closest: () => null,
  getClientRects: () => [1], focus() {}, ...o,
});
const textEl = { tagName: 'DIV', isContentEditable: true, closest: () => null };

test('panelRight: links neben der Leiste, ohne Platz oder Leiste am Rand', () => {
  assert.equal(panelRight(1600, 350, 1100), 508);
  assert.equal(panelRight(1600, 350, null), 8);
  assert.equal(panelRight(600, 350, 320), 8);   // links kein Platz
  assert.equal(panelRight(1000, 350, 0), 8);    // Leiste liegt über dem Inhalt
});

test('insertIntoField: Klartext, eine Zeile je Absatz', () => {
  const calls = [];
  globalThis.document = { execCommand: (...a) => { calls.push(a); return true; } };
  assert.equal(insertIntoField(field(), '<p>Eins <b>zwei</b></p><p>Drei</p>'), true);
  assert.deepEqual(calls, [['insertText', false, 'Eins zwei\nDrei']]);
  assert.equal(insertIntoField(field(), '<figure><img src="x"></figure>'), false);
  delete globalThis.document;
});

function panel(app = {}) {
  window.__app = { canEdit: () => true, ...app };
  const c = factory({ host: 'header' });
  const marked = [];
  c.ablageHtml = async () => '<p>Passage</p>';
  c.ablageMarkInserted = (e) => marked.push(e.id);
  return { c, marked };
}
const entry = { id: 7, preview: 'Passage' };

test('Einfügen geht ins zuletzt benutzte Feld, ohne Vermerk und ohne «und löschen»', async () => {
  const sent = [];
  globalThis.document = { execCommand: (_c, _u, t) => { sent.push(t); return true; } };
  noteFocus(field());
  const { c, marked } = panel({ showEditorCard: true, editMode: true, currentPage: { id: 1 } });
  assert.equal(c.ablageCanInsertAndDelete(entry), false);
  assert.equal(await c.ablageInsert(entry), true);
  assert.deepEqual(sent, ['Passage']);
  assert.deepEqual(marked, []);
  delete globalThis.document;
});

test('Klick in den Editor: der Text ist wieder das Ziel', async () => {
  noteFocus(field());
  noteFocus(textEl);
  const got = [];
  const { c, marked } = panel({
    showEditorCard: true, editMode: true, currentPage: { id: 1 },
    insertStashPassage: (e) => { got.push(e.html); return true; },
  });
  assert.equal(await c.ablageInsert(entry), true);
  assert.deepEqual(got, ['<p>Passage</p>']);
  assert.deepEqual(marked, [7]);
});

test('Ohne Ziel, mit gesperrtem Feld oder nur Abbildung: gesperrt mit Grund', () => {
  noteFocus(textEl);
  const { c } = panel();
  assert.equal(c.ablageCanInsert(entry).reason, 'ablage.insertNeedsField');
  noteFocus(field({ disabled: true }));
  assert.equal(c.ablageCanInsert(entry).reason, 'ablage.insertNeedsField');
  noteFocus(field());
  assert.equal(c.ablageCanInsert({ id: 8, preview: '' }).reason, 'ablage.insertNeedsNotebook');
});

test('Feldwechsel während des Ladens: nichts eingefügt', async () => {
  noteFocus(field());
  const { c } = panel();
  c.ablageHtml = async () => { noteFocus(field()); return '<p>Passage</p>'; };
  assert.equal(await c.ablageInsert(entry), false);
});

function root(o) {
  const log = [];
  return Object.assign({
    log, ...ablagePanelMethods, ablagePanelOpen: false, asideSlot: null, focusActive: false, isAdminOnly: false,
    canOpenPageAside: () => false,
    toggleAblageCard() { log.push('leiste'); },
    _ensurePartial: async () => { log.push('panel'); return true; },
  }, o);
}

test('Wo die Ablage aufgeht: Leiste frei → Leiste, Chat in der Leiste → Panel, andere Karte → Panel', async () => {
  const free = root({ showEditorCard: true, canOpenPageAside: () => true });
  await free.toggleAblageAnywhere();
  assert.deepEqual(free.log, ['leiste']);
  const chat = root({ showEditorCard: true, canOpenPageAside: () => true, asideSlot: 'chat' });
  await chat.toggleAblageAnywhere();
  assert.ok(chat.ablagePanelShown());
  const other = root({});
  await other.toggleAblageAnywhere();
  assert.ok(other.ablagePanelShown());
  await other.toggleAblageAnywhere();
  assert.ok(!other.ablagePanelShown());
});
