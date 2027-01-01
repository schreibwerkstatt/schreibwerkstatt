// Zwei Leisten übereinander (app/app-view/aside.js): wann Chat und Ideen zusammen
// stehen, was beim Schliessen übrig bleibt, was beim Abschnittswechsel mitgeht;
// dazu der Rundgang durch die Bereiche (app/pane-hotkeys.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const mq = { matches: true, addEventListener: (_, fn) => { mq.change = fn; } };
const data = new Map();
globalThis.sessionStorage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); } };
globalThis.window = globalThis;
globalThis.matchMedia = () => mq;
globalThis.document = { querySelector: () => null, addEventListener: () => {}, createElement: () => ({ style: {} }) };

const { asideMethods } = await import('../../public/js/app/app-view/aside.js');
const { asideFlagDescriptors, rootGetterDescriptors } = await import('../../public/js/app/app-root-getters.js');
const { rememberPageView, recallPageView, registerAsideMemory, offerAsideRestore, flushAsideRestore } = await import('../../public/js/app/page-view-memory.js');
const { nextPane } = await import('../../public/js/app/pane-hotkeys.js');

const root = (over = {}) => Object.assign(Object.defineProperties({
  ...asideMethods, asideSlot: null, asideSecond: null, asideRecent: [], asideZoom: false,
  showEditorCard: true, ideenScope: 'page', currentPage: { id: 7 }, originalHtml: '<p>x</p>', lektoratFindings: [],
  canReview: () => true, canOpenPageAside: () => true, $nextTick: (fn) => fn(),
}, asideFlagDescriptors), over);
const open = (r) => [r.asideSlot, r.asideSecond];
test.beforeEach(() => { data.clear(); mq.matches = true; offerAsideRestore(0, null); });

test('Chat und Ideen stehen zusammen, jede andere Leiste löst beide ab', () => {
  const r = root();
  r._setAside('ideen'); r._setAside('chat');
  assert.deepEqual(open(r), ['chat', 'ideen']);
  assert.ok(r.showChatCard && r.showIdeenCard);
  r._setAside('reference');
  assert.deepEqual(open(r), ['reference', null]);
  r._setAside('chat');
  assert.deepEqual(open(r), ['chat', null]);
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

test('Lektorat-Befunde kommen zurück, sobald der Chat geht — nicht, wenn nur die Ideen dazukommen', () => {
  const r = root({ asideSlot: 'chat', lektoratFindings: [{}], _checkDoneBeforeChat: true, checkDone: false });
  r._setAside('ideen');
  assert.equal(r.checkDone, false);
  r.closeAside('chat');
  assert.equal(r.checkDone, true);
});

test('Fenster wird zu klein: die zuletzt gewählte bleibt', () => {
  const shell = {};
  const r = root({ asideSlot: 'chat', asideSecond: 'ideen', $store: { shell } });
  r._initAsidePair();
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

test('Leser-Kommentare treten im schmalen Textbereich hinter die Leiste zurück, der Knopf holt sie', async () => {
  const { findingsTuckMethods } = await import('../../public/js/editor/lektorat-tuck.js');
  const { editorAsideOpen, editorColumnOpen, commentsTucked, findingsTucked } = rootGetterDescriptors;
  const r = Object.defineProperties(Object.assign(root({ pageCommentRailOpen: true, checkDone: false }), findingsTuckMethods), { editorAsideOpen, editorColumnOpen, commentsTucked, findingsTucked });
  r.ablageDock = () => (r.ablagePanelOpen ? 'notebook' : null);
  r.measureFindingsRoom(700);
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
