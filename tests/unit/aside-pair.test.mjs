// Zwei Leisten übereinander (app/app-view/aside.js): welche zusammen stehen und wo, was beim Schliessen übrig bleibt, was beim Abschnittswechsel mitgeht;
// dazu der Rundgang durch die Bereiche (app/pane-hotkeys.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const mq = { matches: true, on: [], addEventListener: (_, fn) => { mq.on.push(fn); }, change: () => mq.on.forEach(fn => fn()) };
const data = new Map();
globalThis.sessionStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); } };
globalThis.window = globalThis;
globalThis.matchMedia = () => mq;
globalThis.document = { querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, createElement: () => ({ style: {} }) };

const { asideMethods } = await import('../../public/js/app/app-view/aside.js');
const { mirrorLayoutMq } = await import('../../public/js/app/layout-mq.js');
const { asideFlagDescriptors, rootGetterDescriptors } = await import('../../public/js/app/app-root-getters.js');
const { rememberPageView, recallPageView, registerAsideMemory, offerAsideRestore, flushAsideRestore } = await import('../../public/js/app/page-view-memory.js');
const { nextStackLevel } = await import('../../public/js/aside-resize.js');
const { ASIDE_MODULES } = await import('../../public/js/app/aside-modules.js');
const { HOTKEYS } = await import('../../public/js/hotkeys.js');
const { nextPane } = await import('../../public/js/app/pane-hotkeys.js');

const root = (over = {}) => Object.assign(Object.defineProperties({
  ...asideMethods, asideSlot: null, asideSecond: null, asideRecent: [], asideZoom: false,
  showEditorCard: true, ideenScope: 'page', currentPage: { id: 7 }, originalHtml: '<p>x</p>', lektoratFindings: [],
  canReview: () => true, canOpenPageAside: () => true, $nextTick: (fn) => fn(),
}, asideFlagDescriptors), over);
const open = (r) => [r.asideSlot, r.asideSecond];
test.beforeEach(() => { data.clear(); mq.matches = true; offerAsideRestore(0, null); });

test('Zwei beliebige Leisten stehen zusammen: die neue oben, die untere weicht', () => {
  const r = root();
  r._setAside('ideen'); r._setAside('chat');
  assert.deepEqual(open(r), ['chat', 'ideen']);
  assert.ok(r.showChatCard && r.showIdeenCard);
  r._setAside('reference');
  assert.deepEqual(open(r), ['reference', 'chat']);
  r._setAside('kontinuitaet');
  assert.deepEqual(open(r), ['kontinuitaet', 'reference']);
  // Liegen gebliebene Kapitel-Ideen stören ein Paar ohne sie nicht.
  const k = root({ asideSlot: 'chat', ideenScope: 'chapter' });
  k._setAside('peek');
  assert.deepEqual(open(k), ['peek', 'chat']);
});

// Flächen samt Ablage (app-view/aside-areas.js), wie in der App verdrahtet.
function areas(over = {}) {
  const r = root({ ablagePanelOpen: false, ablageOnTop: false, focusPageAside: () => {}, t: (k) => k,
    ablageDock() { return this.ablagePanelOpen ? 'notebook' : null; }, ablagePanelShown() { return this.ablagePanelOpen; },
    _ensurePartial: async () => true, $store: { shell: { asidePairFits: true }, nav: {} }, ...over });
  for (const k of ['editorAsideOpen', 'editorColumnOpen', 'kapitelAsideOpen', 'asideBehindAblage', 'asideTop']) Object.defineProperty(r, k, rootGetterDescriptors[k]);
  return r;
}
const shownIn = (r) => [r.asideAt('top'), r.asideAt('bottom')];

test('Menü am Titel: Inhalt einer Fläche wählen, dazu öffnen, tauschen', async () => {
  const r = areas();
  r._setAside('ideen');
  await r.placeAside('reference', 'add');
  assert.deepEqual(shownIn(r), ['reference', 'ideen']);
  await r.placeAside('chat', 'bottom');
  assert.deepEqual(shownIn(r), ['reference', 'chat'], 'nur die gewählte Fläche wechselt');
  await r.placeAside('chat', 'top');
  assert.deepEqual(shownIn(r), ['chat', 'reference'], 'steht schon in der anderen: tauschen');
  await r.placeAside('chat', 'top');
  assert.deepEqual(shownIn(r), ['chat', 'reference']);
  r.swapAsides();
  assert.deepEqual(shownIn(r), ['reference', 'chat']);
  await r.placeAside('peek', 'bottom');
  assert.deepEqual(shownIn(r), ['reference', 'peek']);
});

test('Menü am Titel: die Ablage zählt als Inhalt einer Fläche', async () => {
  const r = areas();
  r._setAside('chat');
  await r.placeAside('ablage', 'add');
  assert.deepEqual(shownIn(r), ['ablage', 'chat']);
  r.swapAsides();
  assert.deepEqual(shownIn(r), ['chat', 'ablage']);
  await r.placeAside('kontinuitaet', 'bottom');
  assert.deepEqual([...shownIn(r), r.ablagePanelOpen], ['chat', 'kontinuitaet', false]);
  await r.placeAside('ablage', 'top');
  assert.deepEqual([...shownIn(r), ...open(r)], ['ablage', 'kontinuitaet', 'kontinuitaet', null]);
  await r.placeAside('ablage', 'bottom');
  await r.placeAside('ablage', 'bottom');
  assert.deepEqual(shownIn(r), ['kontinuitaet', 'ablage']);
  r._setAside(null);
  assert.deepEqual(shownIn(r), ['ablage', null]);
  await r.placeAside('ideen', 'top');
  assert.deepEqual([...shownIn(r), r.ablagePanelOpen], ['ideen', null, false]);
});

test('Einträge des Menüs: allein mit «dazu öffnen», zu zweit mit Verschieben, schmal nur wechseln', async () => {
  const r = areas({ canOpenPageAside: (s) => s !== 'kontinuitaet' });
  const keys = (here) => r.asideMenu(here).map(i => i.key + (i.on ? '*' : ''));
  r._setAside('ideen');
  assert.deepEqual(keys('ideen'), ['top-ideen*', 'top-chat', 'top-reference', 'top-peek', 'top-ablage',
    'sep', 'head', 'add-chat', 'add-reference', 'add-peek', 'add-ablage', 'sep-zoom', 'zoom']);
  r._setAside('chat');
  assert.deepEqual(keys('ideen').slice(-4), ['sep-zoom', 'zoom', 'split', 'move']);
  assert.equal(r.asideMenu('ideen').at(-1).label, 'aside.moveUp');
  const zoom = () => r.asideMenu('ideen').find(i => i.key === 'zoom');
  assert.deepEqual([zoom().on, zoom().icon], [false, 'maximize-2']);
  assert.ok(zoom().keys, 'das Kürzel steht daneben');
  // Hinweis nach dem Mausklick: jeder Eintrag nennt das Kürzel, das ihn auch öffnet.
  const hints = Object.fromEntries(r.asideMenu('ideen').filter(i => i.slot).map(i => [i.slot, i.hotkey]));
  assert.deepEqual(hints, { ideen: 'pageIdeen', chat: 'chatOpen', reference: 'pageReference', peek: 'pagePeek', ablage: 'pageAblage' });
  for (const m of ASIDE_MODULES) assert.equal(m.code, m.hotkey && `Digit${HOTKEYS[m.hotkey].key}`, m.slot);
  r.asideZoom = true;
  assert.deepEqual([zoom().on, zoom().icon], [true, 'minimize-2']);
  r.asideZoom = false;
  // Breit genug, aber zu niedrig für zwei: «kurz gross» wirkt trotzdem.
  r.$store.shell.asidePairFits = false;
  assert.deepEqual(keys('ideen').slice(-2), ['sep-zoom', 'zoom']);
  mq.matches = false;
  r._setAside('ideen');
  assert.deepEqual(keys('ideen'), ['top-ideen*', 'top-chat', 'top-reference', 'top-peek']);
  await r.placeAside('chat', 'top');
  assert.deepEqual(open(r), ['chat', null]);
});

test('Höhe der beiden Leisten: das Kürzel geht von der nächstliegenden Stufe zur nächsten', () => {
  assert.deepEqual([2 / 3, 1 / 2, 1 / 3].map(nextStackLevel), ['equal', 'bottom', 'top']);
  assert.equal(nextStackLevel(0.39), 'top', 'Standard: die kleine obere wird gross');
  assert.equal(nextStackLevel(0.75), 'equal', 'von Hand bis an die Grenze gezogen');
});

test('kein Paar im kleinen Fenster und nicht neben der Kapitelbewertung', () => {
  mq.matches = false;
  const r = root({ asideSlot: 'ideen' });
  r._setAside('chat');
  assert.deepEqual(open(r), ['chat', null]);
  mq.matches = true;
  const k = root({ asideSlot: 'chat', ideenScope: 'chapter' });
  k._setAside('ideen');
  assert.deepEqual(open(k), ['ideen', null]);
});

test('× und Flag schliessen nur die eigene Leiste', () => {
  const r = root({ asideSlot: 'chat', asideSecond: 'ideen' });
  r.closeAside('chat');
  assert.deepEqual(open(r), ['ideen', null]);
  r._setAside('chat');
  r.closeAside('ideen');
  assert.deepEqual(open(r), ['chat', null]);
  r._setAside('ideen');
  r.showChatCard = false;
  assert.deepEqual(open(r), ['ideen', null]);
});

test('Die zuletzt geöffnete steht oben, Schliessen ordnet nichts um', () => {
  const r = root({ ablagePanelOpen: false, ablageOnTop: false, focusPageAside: () => {} });
  for (const k of ['editorAsideOpen', 'kapitelAsideOpen', 'asideBehindAblage', 'asideTop']) Object.defineProperty(r, k, rootGetterDescriptors[k]);
  r._setAside('chat'); r._setAside('ideen');
  assert.equal(r.asideTop, 'ideen');
  r.closeAside('chat'); r._setAside('chat');
  assert.equal(r.asideTop, 'chat', 'Chat zu und wieder auf');
  r.closeAside('ideen'); r._setAside('ideen');
  assert.equal(r.asideTop, 'ideen');
  // Ablage dazu: oben; was danach aufgeht, steht über ihr.
  Object.assign(r, { ablagePanelOpen: true, ablageOnTop: true });
  assert.equal(r.asideTop, 'ablage');
  r.closeAside('chat');
  assert.equal(r.asideTop, 'ablage');
  r._setAside('chat');
  assert.equal(r.asideTop, 'chat');
  r._asideFromBehindAblage('ideen');
  assert.deepEqual([r.asideTop, r.asideSecond, r.ablagePanelOpen], ['ideen', 'chat', false], 'hervorgeholt zählt als geöffnet');
  Object.assign(r, { ablagePanelOpen: true, ablageOnTop: false });
  assert.equal(r.asideTop, 'chat', 'nie eine verdeckte Leiste');
  Object.assign(r, { showEditorCard: false });
  assert.equal(r.asideTop, 'ablage', 'neben einem Board-Chat');
});

test('Ablage neben Chat und Ideen: sie steht an der Stelle der Ideen, wer die Ideen holt, schliesst sie', async () => {
  const r = root({ ablagePanelOpen: false, focusPageAside: () => {} });
  for (const k of ['editorAsideOpen', 'asideBehindAblage', 'ideenCardVisible']) Object.defineProperty(r, k, rootGetterDescriptors[k]);
  r._setAside('ideen'); r._setAside('chat');
  assert.equal(r.ideenCardVisible, true);
  r.ablagePanelOpen = true;
  assert.deepEqual([r.ideenCardVisible, r.showIdeenCard, r.showChatCard], [false, true, true], 'verdeckt, aber weiter belegt');
  r.ablagePanelOpen = false;
  assert.equal(r.ideenCardVisible, true, 'Ablage zu: die Ideen stehen wieder da');
  r.ablagePanelOpen = true;
  r.closeAside('chat');
  assert.deepEqual([r.ideenCardVisible, r.ablagePanelOpen], [true, true], 'Chat zu: Platz für beide');
  r._setAside('chat');
  assert.deepEqual([r.ideenCardVisible, r.ablagePanelOpen], [false, true], 'Chat dazu: die Ablage bleibt');
  assert.equal(r._asideFromBehindAblage('ideen'), true);
  assert.deepEqual([r.ideenCardVisible, r.showChatCard, r.ablagePanelOpen], [true, true, false]);
  const c = root({ asideSlot: 'chat', ablagePanelOpen: true });
  for (const k of ['editorAsideOpen', 'asideBehindAblage']) Object.defineProperty(c, k, rootGetterDescriptors[k]);
  c._setAside('ideen');
  assert.deepEqual([...open(c), c.ablagePanelOpen], ['ideen', 'chat', false], 'neu gewählte Ideen nie unsichtbar');
  for (const [pair, behind] of [[['chat', 'peek'], 'peek'], [['peek', 'ideen'], 'ideen'], [['chat', 'reference'], 'reference'], [['kontinuitaet', 'chat'], 'kontinuitaet']]) {
    Object.assign(c, { asideSlot: pair[0], asideSecond: pair[1], ablagePanelOpen: true });
    assert.equal(c.asideBehindAblage, behind, pair.join('+'));
  }
});

test('«Kurz gross» gilt, solange die Spalte steht, auch wenn nur die Ablage darin bleibt', () => {
  const r = root({ asideZoom: true, ablagePanelOpen: true });
  // Spalte offen: eine Leiste oder die Ablage allein.
  Object.defineProperty(r, 'editorColumnOpen', { get() { return !!this.asideSlot || this.ablagePanelOpen; } });
  r._setAside('chat');
  assert.equal(r.asideZoom, true, 'Leiste kommt zur grossen Ablage dazu');
  r._setAside('reference');
  assert.equal(r.asideZoom, true, 'Wechsel');
  r._setAside(null);
  assert.equal(r.asideZoom, true, 'die Ablage bleibt allein');
  r.ablagePanelOpen = false;
  r._setAside('chat');
  assert.equal(r.asideZoom, false, 'neu geöffnete Spalte beginnt normal');
  r.asideZoom = true;
  r._setAside(null);
  assert.equal(r.asideZoom, false, 'Spalte zu');
});

test('Befundliste neben einer Leiste: erst weicht der Seitenbaum, dann die Liste', async () => {
  const { findingsTuckMethods } = await import('../../public/js/editor/lektorat-tuck.js');
  const TREE = 296;
  const had = globalThis.document;
  const handlers = [];
  const classes = new Set();
  globalThis.document = { ...had, body: { classList: { contains: (c) => classes.has(c) } },
    getElementById: () => ({ getBoundingClientRect: () => ({ width: 280 }), parentElement: {} }) };
  globalThis.getComputedStyle = () => ({ columnGap: '16px' });
  globalThis.addEventListener = (type, fn) => handlers.push(fn);
  const r = Object.assign(root({ findingsNeedTree: false, tree: 'column' }), findingsTuckMethods);
  r.sidebarState = () => r.tree;
  const at = (w) => { r.measureFindingsRoom(w); return [r.findingsNeedTree, r.findingsNarrow]; };
  assert.deepEqual(at(943), [false, false], 'Platz für alles');
  assert.deepEqual(at(539), [false, true], 'auch ohne Baum zu schmal');
  assert.deepEqual(at(591), [true, false], 'ohne Baum reicht es');
  // Der Baum ist weg, der Textkörper breiter: dieselbe Antwort, kein Pendeln.
  r.tree = 'drawer';
  assert.deepEqual(at(591 + TREE), [true, false]);
  assert.deepEqual(at(879 + TREE), [true, false]);
  assert.deepEqual(at(880 + TREE), [false, false], 'breit genug: der Baum kommt zurück');
  assert.deepEqual(at(591 + TREE), [true, false]);
  r.asideZoom = true;
  assert.deepEqual(at(400), [true, true], 'kurz gross: die Liste weicht, der Baum bleibt weg');
  r.asideZoom = false;
  // Am Griff gezogen wird erst beim Loslassen entschieden.
  r.tree = 'column';
  at(943);
  classes.add('col-resizing');
  assert.deepEqual(at(700), [false, true]);
  classes.clear();
  handlers.forEach(fn => fn());
  assert.deepEqual([r.findingsNeedTree, r.findingsNarrow], [true, false]);
  globalThis.document = had;
});

test('Fenster wird zu klein: die zuletzt gewählte bleibt', () => {
  const shell = {};
  const r = root({ asideSlot: 'chat', asideSecond: 'ideen', $store: { shell }, closeStaleDrawer() {} });
  mirrorLayoutMq(shell, { onChange: (f) => r._onLayoutMq(f) });
  assert.equal(shell.asidePairFits, true);
  mq.matches = false;
  mq.change();
  assert.deepEqual(open(r), ['chat', null]);
  assert.equal(shell.asidePairFits, false, 'die Ablage wechselt damit an den Fensterrand');
});

test('Abschnittswechsel: Chat und Ideen gehen mit, die Referenz nicht', () => {
  const pair = root({ asideSlot: 'chat', asideSecond: 'ideen' })._asidePlan({ id: 8 }, false);
  assert.deepEqual(pair.show, ['chat', 'ideen']);
  assert.deepEqual(pair.keep, pair.show);
  assert.deepEqual(pair.views, [{ slot: 'chat', detail: { follow: true } }], 'der Chat lädt das neue Gespräch');
  assert.deepEqual(root({ asideSlot: 'reference' })._asidePlan({ id: 8 }, false).show, []);
  assert.deepEqual(root({ asideSlot: 'chat', canReview: () => false })._asidePlan({ id: 8 }, false).show, []);
});

test('Zurück: gemerktes Paar samt Gespräch, gemerktes «zu» schliesst', () => {
  const off = registerAsideMemory('chat', { read: () => ({ sessionId: 3 }) });
  rememberPageView(root({ asideSlot: 'ideen', asideSecond: 'chat' }));
  rememberPageView(root({ currentPage: { id: 9 } }));
  assert.equal(recallPageView(7).second.slot, 'chat');
  const plan = root()._asidePlan({ id: 7 }, true);
  assert.deepEqual(plan.show, ['ideen', 'chat']);
  assert.deepEqual(plan.views.find(v => v.slot === 'chat').detail, { sessionId: 3 });
  assert.deepEqual(root({ asideSlot: 'chat' })._asidePlan({ id: 9 }, true).show, []);
  mq.matches = false;
  assert.deepEqual(root()._asidePlan({ id: 7 }, true).show, ['ideen'], 'kleines Fenster: nur die erste');
  // Stand eines Tabs aus der Zeit, als die Ablage noch eine Leiste war.
  data.set('page_view_memory', JSON.stringify([['7', { slot: 'chat', second: { slot: 'ablage' } }]]));
  mq.matches = true;
  assert.deepEqual(root()._asidePlan({ id: 7 }, true).show, ['chat']);
  off();
});

test('mehrere Stände werden einzeln zugestellt', () => {
  const got = [];
  const offs = ['chat', 'reference'].map(s => registerAsideMemory(s, { restore: (d) => got.push([s, d]) }));
  globalThis.__app = root();
  offerAsideRestore(7, [{ slot: 'chat', detail: { a: 1 } }, { slot: 'reference', detail: { b: 2 } }]);
  flushAsideRestore();
  assert.deepEqual(got, [['chat', { a: 1 }], ['reference', { b: 2 }]]);
  offs.forEach(f => f());
});

test('Leser-Kommentare treten im schmalen Textbereich hinter die Leiste zurück, der Knopf holt sie', async (t) => {
  const { findingsTuckMethods } = await import('../../public/js/editor/lektorat-tuck.js');
  const { editorAsideOpen, editorColumnOpen, commentsTucked, findingsTucked } = rootGetterDescriptors;
  const r = Object.defineProperties(Object.assign(root({ pageCommentRailOpen: true, checkDone: false }), findingsTuckMethods), { editorAsideOpen, editorColumnOpen, commentsTucked, findingsTucked });
  Object.assign(r, { $store: { shell: { asidePairFits: true } }, ablagePanelShown() { return this.ablagePanelOpen; }, sidebarState: () => 'hidden' });
  const had = globalThis.document;
  globalThis.document = { ...had, body: { classList: { contains: () => false } } };
  t.after(() => { globalThis.document = had; });
  r.measureFindingsRoom(540);
  assert.equal(r.commentsTucked, false, 'ohne Leiste stehen sie neben dem Text');
  r._setAside('chat');
  assert.equal(r.commentsTucked, true);
  r.togglePageComments();
  assert.deepEqual([r.commentsTucked, r.asideSlot], [false, null]);
  r.ablagePanelOpen = true;
  assert.equal(r.commentsTucked, true, 'auch die Ablage allein nimmt die Spalte');
  r.togglePageComments();
  assert.deepEqual([r.commentsTucked, r.ablagePanelOpen], [false, false]);
  Object.assign(r, { ablagePanelOpen: true, checkDone: true });
  assert.equal(r.findingsTucked, true);
  r.showTuckedFindings();
  assert.deepEqual([r.findingsTucked, r.ablagePanelOpen], [false, false]);
  r.checkDone = false;
  r._setAside('chat');
  r.measureFindingsRoom(820);
  assert.equal(r.commentsTucked, false, 'genug Platz für beide');
});

test('F6 geht im Kreis, ohne Fokus ab dem Hauptbereich', () => {
  assert.equal(nextPane(3, 1, 1), 2);
  assert.equal(nextPane(3, 2, 1), 0);
  assert.equal(nextPane(3, 0, -1), 2);
  assert.equal(nextPane(3, -1, 1, 1), 2);
});

test('Bewegung: die Karte läuft mit ihrem Text, umgebrochener Text läuft nicht', async () => {
  const { cardMove } = await import('../../public/js/app/layout-move.js');
  const at = (cl, cr, tl, width = 592) => ({ cardRect: { left: cl, right: cr }, text: { left: tl, width } });
  // Leiste zu: die Karte wächst nach rechts, der Text rückt um die halbe Breite.
  assert.deepEqual(cardMove(at(300, 1000, 354), at(300, 1400, 554)), { dx: -200, left: 200, right: 200 });
  // Leiste auf: nichts zuzuschneiden.
  assert.deepEqual(cardMove(at(300, 1400, 554), at(300, 1000, 354)), { dx: 200, left: -32, right: -32 });
  assert.equal(cardMove(at(300, 1400, 554), at(300, 700, 305, 389)), null);
});
