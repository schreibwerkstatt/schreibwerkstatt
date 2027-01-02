// Ablage von überall: Ziel von «Einfügen», wo die Ablage aufgeht, wann sie zuklappt
// (public/js/ablage/ablage-panel.js, ablage-field.js; docs/ablage.md).
import test from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 1 };
const shell = { asidePairFits: true, boardChats: {} };
let factory = null;
globalThis.window = {
  Alpine: { data: (_n, f) => { factory = f; }, store: (n) => ({ nav, shell })[n] || null },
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
  window.__app = { canEdit: () => true, ...ablagePanelMethods, ...app };
  const c = factory();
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
  const { c, marked } = panel({ showBookChatCard: true });
  assert.equal(c.ablageCanInsertAndDelete(entry), false);
  assert.equal(await c.ablageInsert(entry), true);
  assert.deepEqual(sent, ['Passage']);
  assert.deepEqual(marked, []);
  delete globalThis.document;
});

test('ablageDock: zweiter Abschnitt einer offenen Leiste, im Notebook-Editor auch allein, sonst oben rechts', () => {
  const dock = (flags, { fits = true, solo = fits, chats = {} } = {}) => {
    Object.assign(shell, { asidePairFits: fits, ablageColumnFits: solo, boardChats: chats });
    try { return ablagePanelMethods.ablageDock.call({ ...ablagePanelMethods, ablagePanelOpen: true, ...flags }); } finally { Object.assign(shell, { asidePairFits: true, boardChats: {} }); }
  };
  for (const [key, flag] of [['plot', 'showPlotCard'], ['ideen', 'showIdeenBoardCard'], ['recherche', 'showRechercheCard']]) {
    assert.equal(dock({ [flag]: true }, { chats: { [key]: { open: true } } }), key);
    assert.equal(dock({ [flag]: true }), 'top', `${key}: Chat zu, keine eigene Spalte`);
    assert.equal(dock({ [flag]: true }, { chats: { [key]: { open: true } }, fits: false }), 'top', `${key}: Fenster zu klein oder zu niedrig`);
    assert.equal(dock({ showBookChatCard: true }, { chats: { [key]: { open: true } } }), 'top', 'Chat einer verlassenen Karte zählt nicht');
  }
  assert.equal(dock({ showEditorCard: true, asideSlot: 'chat' }), 'notebook');
  assert.equal(dock({ showEditorCard: true, asideSlot: 'chat', asideSecond: 'ideen' }), 'notebook', 'beide Hälften belegt: an der Stelle der Ideen');
  assert.equal(dock({ showEditorCard: true }), 'notebook', 'keine Leiste offen: eigene Spalte');
  assert.equal(dock({ showEditorCard: true }, { fits: false }), 'top', 'Fenster zu klein');
  const narrow = { fits: false, solo: true };
  assert.equal(dock({ showEditorCard: true }, narrow), 'notebook', 'schmaler: allein reicht der Platz');
  assert.equal(dock({ showEditorCard: true, asideSlot: 'chat' }, narrow), 'top', 'schmaler: die Leiste steht unter dem Text');
  assert.equal(dock({ showBookOverviewCard: true }, narrow), 'top');
  assert.equal(dock({ showKapitelReviewCard: true, asideSlot: 'ideen-chapter' }), 'kapitel');
  assert.equal(dock({ showBookEditorCard: true }), 'top');
  assert.equal(dock({ showBookOverviewCard: true }), 'top');
  assert.equal(dock({ ablagePanelOpen: false }), null);
  assert.equal(dock({ focusActive: true }), null);
});

test('Schmales Fenster: neben der Ablage wird der Seitenbaum zur Schublade, ohne die gemerkte Wahl zu ändern', async () => {
  const { sidebarMethods } = await import('../../public/js/app/sidebar.js');
  const store = { shell: Object.assign(shell, { asidePairFits: false, ablageColumnFits: true, narrowLayout: false, sidebarHidden: false }) };
  let drawer = 0;
  const r = { ...ablagePanelMethods, ...sidebarMethods, $store: store, hasSidebar: true, showEditorCard: true, ablagePanelOpen: true, toggleSidebarDrawer: () => { drawer++; } };
  try {
    assert.equal(r.sidebarAway(), true);
    r.toggleSidebar();
    assert.deepEqual([drawer, store.shell.sidebarHidden], [1, false], 'das Kürzel öffnet die Schublade');
    r.ablagePanelOpen = false;
    assert.equal(r.sidebarAway(), false, 'Ablage zu: der Baum steht wieder');
    Object.assign(r, { ablagePanelOpen: true });
    shell.asidePairFits = true;
    assert.equal(r.sidebarAway(), false, 'breit: Platz für beide');
  } finally { Object.assign(shell, { asidePairFits: true, ablageColumnFits: true }); }
});

test('Nach dem Einfügen bleibt die Ablage offen, auch oben rechts', async () => {
  globalThis.document = { execCommand: () => true };
  noteFocus(field());
  const { c } = panel({ ablagePanelOpen: true, showBookOverviewCard: true });
  assert.equal(await c.ablageInsert(entry), true);
  assert.equal(window.__app.ablagePanelOpen, true);
  delete globalThis.document;
});

test('Ziel von «Einfügen» folgt der offenen Karte', () => {
  const host = (app) => panel(app).c.ablageHostName();
  assert.equal(host({ showEditorCard: true }), 'notebook');
  assert.equal(host({ showBookEditorCard: true }), 'bookEditor');
  assert.equal(host({ showRechercheCard: true }), 'field');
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

test('Grund für die ganze Liste: ohne Ziel ein Hinweis, mit Ziel keiner, auch wenn eine Passage nicht passt', () => {
  const reading = panel({ showEditorCard: true, editMode: false }).c;
  assert.equal(reading.ablageBlockedKey(), 'ablage.insertNeedsEdit');
  noteFocus(textEl);
  assert.equal(panel().c.ablageBlockedKey(), 'ablage.insertNeedsField');
  noteFocus(field());
  const { c } = panel();
  assert.equal(c.ablageBlockedKey(), '');
  assert.equal(c.ablageCanInsert({ id: 8, preview: '' }).ok, false);
});

test('Feldwechsel während des Ladens: nichts eingefügt', async () => {
  noteFocus(field());
  const { c } = panel();
  c.ablageHtml = async () => { noteFocus(field()); return '<p>Passage</p>'; };
  assert.equal(await c.ablageInsert(entry), false);
});

function root(o) {
  return Object.assign({
    ...ablagePanelMethods, ablagePanelOpen: false, focusActive: false, isAdminOnly: false,
    _ensurePartial: async () => true,
  }, o);
}

test('Auf und zu: der Fokus geht beim Schliessen in den Text bzw. auf den Kopf-Knopf zurück', async () => {
  const log = [];
  const inside = { closest: () => ({}) };
  globalThis.document = { fullscreenElement: null, activeElement: null, querySelector: () => ({ focus: () => log.push('knopf') }) };
  const r = root({ returnFromAside: () => log.push('text') });
  await r.toggleAblageAnywhere();
  assert.ok(r.ablagePanelShown());
  await r.toggleAblageAnywhere();
  assert.ok(!r.ablagePanelShown());
  assert.deepEqual(log, [], 'Fokus lag ausserhalb: nicht anfassen');
  for (const editor of [false, true]) {
    Object.assign(r, { ablagePanelOpen: true, showEditorCard: editor });
    document.activeElement = inside;
    await r.toggleAblageAnywhere({ focus: true });
    assert.ok(!r.ablagePanelShown());
  }
  assert.deepEqual(log, ['knopf', 'text']);
  delete globalThis.document;
});

test('Per Tastatur neben jeder Karte: zuerst in die offene Ablage, erst von dort schliessen', async () => {
  const r = root({ showEditorCard: false, ablagePanelOpen: true });
  globalThis.document = { fullscreenElement: null, activeElement: null, querySelector: () => null };
  globalThis.requestAnimationFrame = () => {};
  await r.toggleAblageAnywhere({ focus: true });
  assert.ok(r.ablagePanelShown());
  delete globalThis.document;
  delete globalThis.requestAnimationFrame;
});

test('⌘/Strg+Shift+8 hinter einem Dialog legt nichts ab; eine Markierung im Dialog schon', async () => {
  const { stashHotkeyMethods } = await import('../../public/js/ablage/stash-hotkey.js');
  const press = (inDialog) => {
    const active = { tagName: 'TEXTAREA', value: 'Satz', selectionStart: 0, selectionEnd: 4, closest: (sel) => (inDialog && sel === 'dialog[open]' ? {} : null) };
    globalThis.document = { activeElement: active, querySelector: (sel) => (sel === 'dialog[open]' ? {} : null), getSelection: () => null };
    const e = { ctrlKey: true, shiftKey: true, code: 'Digit8', repeat: true, preventDefault() { this.prevented = true; } };
    stashHotkeyMethods.handleStashHotkey.call({ canEdit: () => true, toggleAblageAnywhere: () => assert.fail('öffnet nicht') }, e);
    delete globalThis.document;
    return !!e.prevented;
  };
  assert.deepEqual([press(false), press(true)], [false, true]);
});

test('Kartenwechsel, während das Panel noch lädt: es geht nicht nachträglich auf', async () => {
  const r = root({ _navSeq: 1 });
  r._ensurePartial = async () => { r._navSeq = 2; return true; };
  await r.toggleAblageAnywhere();
  assert.equal(r.ablagePanelOpen, false);
});

test('Schliessen gibt den Fokus nur nach Tastatur zurück, wie bei jeder Leiste', () => {
  const close = (visible, ...args) => {
    const calls = [];
    const inPanel = { closest: () => ({}), matches: (sel) => sel === ':focus-visible' && visible };
    globalThis.document = { activeElement: inPanel, querySelector: () => null };
    const root = { ...ablagePanelMethods, showEditorCard: true, ablagePanelOpen: true, returnFromAside: () => calls.push('text') };
    root.closeAblage(...args);
    assert.equal(root.ablagePanelOpen, false);
    delete globalThis.document;
    return calls;
  };
  const esc = { type: 'keydown', preventDefault() {}, stopPropagation() {} };
  assert.deepEqual(close(false), [], 'Klick auf ×: auf Touch ginge sonst die Bildschirmtastatur auf');
  assert.deepEqual(close(true), ['text'], '× per Tastatur');
  assert.deepEqual(close(false, esc), ['text'], 'Esc zählt immer als Tastatur, auch nach einem Klick in die Liste');
});
