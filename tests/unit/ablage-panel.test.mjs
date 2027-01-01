// Ablage von überall: Ziel von «Einfügen», wo die Ablage aufgeht, wann sie zuklappt
// (public/js/ablage/ablage-panel.js, ablage-field.js; docs/ablage.md).
import test from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
let factory = null;
globalThis.window = {
  Alpine: { data: (_n, f) => { factory = f; }, store: (n) => (n === 'nav' ? nav : null) },
  addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
};
const { ablagePanelMethods } = await import('../../public/js/ablage/ablage-panel.js');
const { noteFocus, insertIntoField } = await import('../../public/js/ablage/ablage-field.js');
const { registerAblageCard } = await import('../../public/js/cards/ablage-card.js');
registerAblageCard();

const field = (o = {}) => ({
  tagName: 'TEXTAREA', isConnected: true, disabled: false, readOnly: false, closest: () => null,
  getClientRects: () => [1], focus() {}, ...o,
});
const textEl = { tagName: 'DIV', isContentEditable: true, closest: () => null };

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

test('Nach dem Einfügen klappt das Panel zu, ohne Einfügen bleibt es offen', async () => {
  globalThis.document = { execCommand: () => true };
  noteFocus(field());
  const { c } = panel({ ablagePanelOpen: true });
  c.ablageHtml = async () => null;
  assert.equal(await c.ablageInsert(entry), false);
  assert.equal(window.__app.ablagePanelOpen, true);
  c.ablageHtml = async () => '<p>Passage</p>';
  assert.equal(await c.ablageInsert(entry), true);
  assert.equal(window.__app.ablagePanelOpen, false);
  delete globalThis.document;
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

test('Wo die Ablage aufgeht: neben dem Editor immer die Leiste, auch statt des Chats; andere Karte → Panel', async () => {
  for (const asideSlot of [null, 'chat', 'ideen']) {
    const ed = root({ showEditorCard: true, canOpenPageAside: () => true, asideSlot });
    await ed.toggleAblageAnywhere();
    assert.deepEqual(ed.log, ['leiste']);
    assert.ok(!ed.ablagePanelShown());
  }
  const other = root({});
  await other.toggleAblageAnywhere();
  assert.ok(other.ablagePanelShown());
  await other.toggleAblageAnywhere();
  assert.ok(!other.ablagePanelShown());
});

test('Kartenwechsel, während das Panel noch lädt: es geht nicht nachträglich auf', async () => {
  const r = root({ _navSeq: 1 });
  r._ensurePartial = async () => { r._navSeq = 2; return true; };
  await r.toggleAblageAnywhere();
  assert.equal(r.ablagePanelOpen, false);
});
