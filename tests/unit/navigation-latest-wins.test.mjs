// Navigation: die jüngste Absicht gewinnt. Karten- und Abschnittswechsel warten
// auf Partials und Daten; wer währenddessen etwas anderes wählt, darf vom
// überholten Wechsel nicht mehr weggeholt werden (`_navSeq`, app/nav-intent.js).
// Dazu: Buchwahl während eines Hash-Sprungs und die gezählte URL-Sperre.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = globalThis.window || {};
const events = [];
globalThis.window.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.window.addEventListener = () => {};
globalThis.window.removeEventListener = () => {};
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(t, i) { this.type = t; this.detail = i?.detail; } };

const { appViewMethods } = await import('../../public/js/app/app-view.js');
const { appNavigationMethods } = await import('../../public/js/app/app-navigation.js');
const { appHashRouterMethods } = await import('../../public/js/app/app-hash-router.js');
const { kapitelReviewMethods } = await import('../../public/js/book/kapitel-review.js');
const { asideFlagDescriptors } = await import('../../public/js/app/app-root-getters.js');
const { EXCLUSIVE_CARDS } = await import('../../public/js/cards/feature-registry.js');
const { appJobsCoreMethods } = await import('../../public/js/app/app-jobs-core.js');
const { contentRepo } = await import('../../public/js/repo/content.js');
contentRepo.loadPage = async (id) => ({ id, html: `<p>${id}</p>`, updated_at: '2026-01-01' });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mk(delays = {}, extra = {}) {
  events.length = 0;
  globalThis.location = { pathname: '/', search: '', hash: '' };
  const hist = [];
  globalThis.history = {
    state: null,
    pushState(_s, _t, url) { hist.push('push ' + url); globalThis.location.hash = url; },
    replaceState(_s, _t, url) { if (url !== globalThis.location.hash) hist.push('replace ' + url); globalThis.location.hash = url.startsWith('#') ? url : ''; },
  };
  const c = { ...appViewMethods, ...appNavigationMethods, ...appHashRouterMethods, ...kapitelReviewMethods, hist };
  for (const e of EXCLUSIVE_CARDS) c[e.flag] = false;
  Object.assign(c, {
    _navSeq: 0, _asideSeq: 0, _applyingHash: 0, _hashInitialized: true, _initialApplyDone: true, _enteredBookId: '1',
    asideSlot: null, asideRecent: [], ideenScope: 'page', showEditorCard: false, currentPage: null, lektoratFindings: [],
    $store: {
      nav: { selectedBookId: '1', pages: [{ id: 11, name: 'A' }, { id: 12, name: 'B' }], tree: [], books: [{ id: 1 }, { id: 2 }], cardTab: {} },
      session: { currentUser: { isAdmin: true } }, config: { effectiveProviderClass: 'cloud' },
      catalog: {}, catalogUi: {}, jobs: {}, badges: {}, progress: {}, shell: {},
    },
    t: (k) => k, statuses: [], setStatus(m) { this.statuses.push(m); this.status = m; },
    _showJobToast(m) { this.toast = m.message; },
    $nextTick: async (f) => f?.(),
    currentBuchtyp: () => 'roman', canReview: () => true, canEdit: () => true,
    _scrollToCardByKey() {}, _scrollToEditorCard() {}, _updatePageViewHeight() {}, _loadPageBadgeCounts() {},
    _touchBookOpened() {}, _loadBookRole: async () => {}, _loadBookFlagsForCurrentBook() {}, _startCollabPoll() {},
    _resetBookScopedState() {}, loadPages: async () => {},
    loadChapterFigures() {}, loadPageHistory: async () => {}, kapitelReviewChapterOptions: () => [{ id: 5 }],
    _ensurePartial: async (n) => { await wait(delays[n] ?? 0); return true; },
    ...extra,
  });
  return Object.defineProperties(c, asideFlagDescriptors);
}
const toggleOf = (partial) => EXCLUSIVE_CARDS.find((e) => e.partial === partial).toggle;
const open = (c) => [...EXCLUSIVE_CARDS.filter((e) => c[e.flag]).map((e) => e.partial),
  c.showEditorCard ? 'editor:' + c.currentPage?.id : null].filter(Boolean);
const quiet = (p) => Promise.resolve(p).catch(() => {});

test('langsame Karte, dann eine andere: die zuletzt geklickte bleibt', async () => {
  const c = mk({ figuren: 60 });
  const slow = c[toggleOf('figuren')]();
  await wait(5);
  await c[toggleOf('orte')]();
  await slow;
  assert.deepEqual(open(c), ['orte']);
});

test('langsame Karte, dann ein Abschnitt: der Editor bleibt stehen', async () => {
  const c = mk({ figuren: 80 });
  const slow = c[toggleOf('figuren')]();
  await wait(5);
  quiet(c.selectPage(c.$store.nav.pages[1]));
  await slow;
  await wait(20);
  assert.deepEqual(open(c), ['editor:12']);
});

test('langsamer Abschnitt, dann eine Karte bzw. die Kapitelbewertung', async () => {
  for (const go of [(c) => c[toggleOf('orte')](), (c) => c.openKapitelReviewForChapter(5), (c) => c._jumpToMainCard('plot', 'plot')]) {
    const c = mk({ 'editor-notebook': 60 });
    const slow = quiet(c.selectPage(c.$store.nav.pages[0]));
    await wait(5);
    await go(c);
    const shown = open(c);
    await wait(80);
    assert.deepEqual(open(c), shown);
    assert.equal(c.showEditorCard, false);
  }
});

test('langsamer Abschnittswechsel, dann Klick zurück auf den offenen Abschnitt', async () => {
  const c = mk({ 'editor-notebook': 40 });
  Object.assign(c, { currentPage: c.$store.nav.pages[0], showEditorCard: false });
  quiet(c.selectPage(c.$store.nav.pages[1]));
  await wait(5);
  await quiet(c.selectPage({ id: 11, name: 'A' }));
  await wait(60);
  assert.equal(c.currentPage.id, 11);
});

test('Buchwechsel bricht einen laufenden Karten- oder Abschnittswechsel ab', async () => {
  for (const go of [(c) => c[toggleOf('figuren')](), (c) => c.selectPage(c.$store.nav.pages[0])]) {
    const c = mk({ figuren: 60, 'editor-notebook': 60 });
    quiet(go(c));
    await wait(5);
    c.$store.nav.selectedBookId = '2';
    await c.resetView({ force: true });
    await wait(90);
    assert.deepEqual(open(c), ['bookoverview']);
  }
});

test('Leiste: überholter Klick öffnet sie nicht mehr', async () => {
  const c = mk({ chat: 50 });
  Object.assign(c, { currentPage: { id: 11 }, showEditorCard: true });
  const slow = c.toggleChatCard();
  await wait(5);
  await c.toggleReferenceCard();
  await slow;
  assert.equal(c.asideSlot, 'reference');
  const d = mk({ chat: 50 });
  Object.assign(d, { currentPage: { id: 11 }, showEditorCard: true });
  const slow2 = d.toggleChatCard();
  await wait(5);
  await d[toggleOf('orte')]();
  await slow2;
  assert.equal(d.asideSlot, null);
});

test('Buchwahl während eines Hash-Sprungs: das gewählte Buch wird geladen, der Sprung gibt auf', async () => {
  const entered = [];
  const c = mk({}, { loadPages: async function () { entered.push(this.$store.nav.selectedBookId); await wait(30); } });
  c.$store.nav.books.push({ id: 3 });
  globalThis.location.hash = '#book/2/orte';
  const jump = c._applyHash();
  await wait(5);
  c.$store.nav.selectedBookId = '3';
  await c.resetView({ force: true });
  const chosen = c._onSelectedBookChanged('3');
  await jump; await chosen;
  assert.deepEqual(entered, ['2', '3']);
  assert.deepEqual(open(c), ['bookoverview'], 'die Karte des überholten Sprungs geht nicht auf');
  assert.equal(c._applyingHash, 0);
});

test('Buchwechsel des Routers: der Watcher lädt nicht ein zweites Mal', async () => {
  let loads = 0;
  const c = mk({}, { loadPages: async () => { loads++; } });
  await c._switchToBook(2);
  await c._onSelectedBookChanged('2');
  assert.equal(loads, 1);
});

test('Sprung in ein anderes Buch lässt den Abschnitt des alten nicht offen', async () => {
  const c = mk({}, { resetPage() { this.currentPage = null; this.showEditorCard = false; } });
  Object.assign(c, { currentPage: { id: 11 }, showEditorCard: true });
  await c._switchToBook(2);
  assert.equal(c.showEditorCard, false);
});

test('URL-Sperre zählt: zwei überlappende Klammern geben sie erst am Ende frei', async () => {
  const c = mk();
  c.showOrteCard = true;
  c._beginNavigation();
  c._beginNavigation();
  c._endNavigation();
  assert.ok(c._applyingHash);
  assert.deepEqual(c.hist, []);
  c._endNavigation();
  assert.ok(!c._applyingHash);
  assert.deepEqual(c.hist, ['push #book/1/orte']);
});

test('#book/:id und die Übersicht sind im Verlauf ein Schritt', async () => {
  const c = mk();
  globalThis.location.hash = '#book/1';
  await c._applyHash();
  assert.deepEqual(open(c), ['bookoverview']);
  assert.deepEqual(c.hist, ['replace #book/1/uebersicht']);
});

test('toter Abschnitt: Übersicht statt eines anderen Abschnitts, mit Meldung', async () => {
  const c = mk({}, { _maybeOpenBookOverview(o) { this.landing = o; this.status = ''; } });
  globalThis.location.hash = '#book/1/page/999';
  await c._applyHash();
  assert.equal(c.landing?.restoreLastPage, false);
  assert.equal(c.toast, 'app.sectionGone');
});

test('Motiv- und Plot-Sprung zeigen den Reiter, auf dem das Ziel steht', async () => {
  const { takeCardRequest, CARD_REQUEST } = await import('../../public/js/cards/card-request.js');
  const c = mk();
  Object.assign(c, { showMotivCard: true, showPlotCard: false });
  c.$store.nav.cardTab.motivTab = 'checks';
  await c.openMotifById(4);
  assert.equal(takeCardRequest(CARD_REQUEST.MOTIV_TAB), 'graph');
  c.$store.nav.cardTab.motivTab = 'outline';
  await c.openMotifById(4);
  assert.equal(takeCardRequest(CARD_REQUEST.MOTIV_TAB), 'outline', 'eine Ansicht mit Detail bleibt');
  await c.openPlotForDraftFigure(3);
  assert.equal(takeCardRequest(CARD_REQUEST.PLOT_TAB), 'board');
});

// ── Nach dem Überholen: Adresse, Kartenwünsche, Sprungfilter ─────────────────
test('Hash-Sprung überholt: die Adresse zeigt die Karte, die wirklich offen ist', async () => {
  const c = mk({ figuren: 60 });
  globalThis.location.hash = '#book/1/figuren';
  const jump = c._applyHash();
  await wait(5);
  await c[toggleOf('orte')]();
  await jump;
  await wait(5);
  assert.deepEqual(open(c), ['orte']);
  assert.equal(globalThis.location.hash, '#book/1/orte');
});

test('Hash-Sprung überholt, der jüngere Wechsel lädt noch: kein Zwischenschritt im Verlauf', async () => {
  const c = mk({ figuren: 30, orte: 60 });
  globalThis.location.hash = '#book/1/figuren';
  const jump = c._applyHash();
  await wait(5);
  const click = c[toggleOf('orte')]();
  await jump;
  await wait(5);
  assert.deepEqual(c.hist, []);
  await click;
});

test('Sprung ins andere Buch überholt: die Adresse folgt dem Klick', async () => {
  const c = mk({}, { loadPages: async () => { await wait(40); } });
  globalThis.location.hash = '#book/1/uebersicht';
  const jump = c._switchToBook(2);
  await wait(5);
  await c[toggleOf('orte')]();
  assert.equal(await jump, false);
  await wait(5);
  assert.equal(globalThis.location.hash, '#book/2/orte');
});

test('Karte ging nicht auf: ihr Wunsch verfällt statt das nächste Öffnen zu treffen', async () => {
  const { takeCardRequest, CARD_REQUEST } = await import('../../public/js/cards/card-request.js');
  const c = mk({}, { _ensurePartial: async (n) => n !== 'chat' && n !== 'plot' });
  c.currentPage = { id: 11 };
  await c.openPageChatDraft('Frage');
  assert.equal(takeCardRequest(CARD_REQUEST.PAGE_CHAT_DRAFT), null);
  await c.openPlotForDraftFigure(3);
  assert.equal(takeCardRequest(CARD_REQUEST.PLOT_TAB), null);
});

test('Buchsprung auf eine gesperrte Karte: Übersicht statt leerer Fläche', async () => {
  const c = mk({}, { currentBuchtyp: () => 'journalistisch', resetPage() { this.showEditorCard = false; } });
  c.showOrteCard = true;
  c._loadBookRole = async () => { c._closeOtherMainCards('none'); };
  c._ensurePartial = async (n) => n !== 'plot';
  globalThis.location.hash = '#book/2/plot';
  await c._applyHash();
  assert.deepEqual(open(c), ['bookoverview']);
});

test('Klick auf eine gesperrte Karte bricht den laufenden Wechsel nicht ab', async () => {
  const c = mk({ figuren: 30 });
  const slow = c[toggleOf('figuren')]();
  await wait(5);
  c.$store.session.currentUser.isAdmin = false;
  const admin = EXCLUSIVE_CARDS.find((e) => e.admin && !e.bespoke);
  assert.equal(await c[admin.toggle](), false);
  await slow;
  assert.deepEqual(open(c), ['figuren']);
});

test('Überholter Figuren-Sprung wählt nichts aus', async () => {
  const c = mk({ figuren: 40 });
  c.$store.catalogUi = { figurenFilters: {}, selectedFigurId: null };
  const jump = c.openFigurById(9);
  await wait(5);
  await c[toggleOf('orte')]();
  await jump;
  assert.equal(c.$store.catalogUi.selectedFigurId, null);
});

test('Zurück überholt: auch dann folgt die Adresse der offenen Karte', async () => {
  const c = mk({ figuren: 60 });
  c._hashUserActed = false;
  globalThis.location.hash = '#book/1/figuren';
  const back = c._onHashChange({ oldURL: '#book/1/uebersicht' }, { revisit: true });
  await wait(5);
  await c[toggleOf('orte')]();
  await back;
  await wait(5);
  assert.deepEqual(open(c), ['orte']);
  assert.equal(globalThis.location.hash, '#book/1/orte');
});

test('Hash-Sprung vom Buchwechsel überholt: keine Übersicht dazwischen, kein Eintrag ersetzt', async () => {
  const c = mk({}, { loadPages: async () => { await wait(30); } });
  globalThis.location.hash = '#book/2/figuren';
  const jump = c._applyHash();
  await wait(5);
  const other = c._switchToBook(1);
  await jump;
  assert.deepEqual(open(c), []);
  assert.equal(c.hist.some((h) => h.startsWith('replace')), false);
  await other;
});

test('Doppelklick auf einen Kartenwunsch: der überholte Aufruf nimmt ihn dem zweiten nicht weg', async () => {
  const { openCardWith, takeCardRequest } = await import('../../public/js/cards/card-request.js');
  let first; let second;
  const a = openCardWith('pageChatDraft', 'Frage', () => new Promise((r) => { first = r; }));
  const b = openCardWith('pageChatDraft', 'Frage', () => new Promise((r) => { second = r; }));
  first(false);
  await a;
  second(true);
  await b;
  assert.equal(takeCardRequest('pageChatDraft'), 'Frage');
});

// ── Zielkarte schon offen ────────────────────────────────────────────────────
const filters = () => ({ orteFilters: {}, figurenFilters: {}, szenenFilters: {}, ereignisseFilters: {}, songsFilters: {} });
test('Sprung in die schon offene Karte überholt den Wechsel, der noch lädt', async () => {
  const doc = globalThis.document;
  globalThis.requestAnimationFrame ||= (f) => setTimeout(f, 0);
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
  const jumps = {
    orte: ['showOrteCard', (c) => c.openOrtById(3)],
    szenen: ['showSzenenCard', (c) => c.openSzeneById(3)],
    ereignisse: ['showEreignisseCard', (c) => c.openEreignisById(3)],
    search: ['showSearchCard', (c) => c.openSearchWithQuery('x')],
    kapitelreview: ['showKapitelReviewCard', (c) => c.openIdeenForChapter(5)],
    motiv: ['showMotivCard', (c) => c._openJobTarget({ type: 'motif-scan' })],
    plot: ['showPlotCard', (c) => { globalThis.location.hash = '#book/1/plot'; return c._applyHash(); }],
  };
  for (const [partial, [flag, go]] of Object.entries(jumps)) {
    const c = mk({ figuren: 40 }, { _openJobTarget: appJobsCoreMethods._openJobTarget });
    c.$store.catalogUi = filters();
    c[flag] = true;
    const slow = c[toggleOf('figuren')]();
    await wait(5);
    await go(c);
    await slow;
    assert.deepEqual(open(c), [partial]);
  }
  await wait(5);
  if (doc) globalThis.document = doc; else delete globalThis.document;
});

test('Adresse eines Abschnitts, dessen Baum nicht geladen ist: Übersicht statt leerer Fläche', async () => {
  const c = mk({}, { resetPage() { this.currentPage = null; this.showEditorCard = false; } });
  c.$store.nav.pages = [];
  Object.assign(c, { currentPage: { id: 11 }, showEditorCard: true });
  globalThis.location.hash = '#book/2/page/99';
  await c._applyHash();
  assert.deepEqual(open(c), ['bookoverview']);
  assert.equal(c.hist.some((h) => h.startsWith('replace')), false, 'der Eintrag bleibt im Verlauf');
});

test('Start über «/»: auch der erste Sprung danach landet auf der Übersicht, wenn sein Ziel gesperrt ist', async () => {
  const c = mk({}, { _ensurePartial: async (n) => n !== 'plot' });
  c._initialApplyDone = false;
  globalThis.location.hash = '#book/1/plot';
  await c._applyHash();
  assert.deepEqual(open(c), ['bookoverview']);
});

test('Job eines anderen Buchs, Zielkarte schon offen: die Adresse wechselt mit', async () => {
  const c = mk({}, { navigateToJob: appJobsCoreMethods.navigateToJob, _openJobTarget: appJobsCoreMethods._openJobTarget });
  globalThis.location.hash = '#book/1/motiv';
  c.showMotivCard = true;
  await c.navigateToJob({ type: 'motif-scan', bookId: 2 });
  await wait(5);
  assert.match(globalThis.location.hash, /^#book\/2\/motiv/);
});

test('Editor nicht ladbar: die Landung zeigt die Übersicht', async () => {
  const c = mk({}, { _ensurePartial: async (n) => n !== 'editor-notebook' });
  const page = { id: 11, name: 'A' };
  c.selectPage = async () => {};
  const get = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = () => JSON.stringify(11);
  c.$store.nav.pages = [page];
  try { await c._maybeOpenBookOverview(); } finally { globalThis.localStorage.getItem = get; }
  assert.deepEqual(open(c), ['bookoverview']);
});

test('Überholter Sprung, und der jüngere Wechsel scheitert: die Adresse zeigt die offene Karte', async () => {
  const c = mk({}, { _ensurePartial: async (n) => { await wait({ figuren: 20, orte: 60 }[n] ?? 0); return n !== 'orte'; } });
  c.showPlotCard = true;
  globalThis.location.hash = '#book/1/figuren';
  const jump = c._applyHash();
  await wait(5);
  const click = c[toggleOf('orte')]();
  await jump;
  assert.equal(globalThis.location.hash, '#book/1/figuren');
  await click;
  await wait(10);
  assert.deepEqual(open(c), ['plot']);
  assert.equal(globalThis.location.hash, '#book/1/plot');
});

test('Ereignis-Adresse, Karte geht nicht auf: der Ansichtswunsch verfällt', async () => {
  const { takeCardRequest, URL_TABS } = await import('../../public/js/cards/card-request.js');
  const c = mk({}, { _ensurePartial: async (n) => n !== 'ereignisse' });
  c.$store.catalogUi = filters();
  globalThis.location.hash = '#book/1/ereignis/4/erzaehlt';
  await c._applyHash();
  assert.equal(takeCardRequest(URL_TABS.ereignisse.request), null);
});

test('Buchwechsel per Sprung: Anzeige und Poller des Buch-Lektorats bleiben beim alten Buch', () => {
  const c = mk({}, { loadRecentPages() {}, _restoreBookPrefs() {} });
  const timer = setInterval(() => {}, 1e5);
  Object.assign(c, { batchLoading: true, batchProgress: 40, batchStatus: 'läuft', _batchPollTimer: timer });
  appViewMethods._resetBookScopedState.call(c);
  clearInterval(timer);
  assert.deepEqual([c.batchLoading, c.batchProgress, c.batchStatus, c._batchPollTimer], [false, 0, '', null]);
});

test('Klick während des Starts: die eigene Landung überholt ihn nicht', async () => {
  // Der Start landet auf dem Abschnitt und schreibt dessen Adresse; der Klick lädt noch.
  const c = mk({ figuren: 60 }, { resetPage() { this.currentPage = null; this.showEditorCard = false; } });
  Object.assign(c, { currentPage: c.$store.nav.pages[0], showEditorCard: true });
  globalThis.location.hash = '#book/1';
  const applied = globalThis.location.hash;
  c._replaceDeadHash(applied);
  assert.equal(globalThis.location.hash, '#book/1/page/11');
  const click = c[toggleOf('figuren')]();
  await wait(5);
  await c._applyHashChangesSince(applied, () => quiet(c._applyHash()));
  await click;
  assert.deepEqual(open(c), ['figuren']);
});

test('Link während des Starts: er wird angewendet, auch nach der eigenen Landung', async () => {
  const c = mk({});
  c.showBookOverviewCard = true;
  globalThis.location.hash = '#book/1';
  c._replaceDeadHash('#book/1');
  globalThis.location.hash = '#book/1/figuren';
  await c._applyHashChangesSince('#book/1', () => quiet(c._applyHash()));
  assert.deepEqual(open(c), ['figuren']);
});

test('Kommentar-Direktlink lädt noch, der User klickt eine Karte: die Karte bleibt', async () => {
  const c = mk({ figuren: 60 });
  c.showBookEditorCard = true;
  const before = globalThis.fetch;
  globalThis.fetch = async () => { await wait(30); return new Response(JSON.stringify([{ token: 't', kind: 'book' }]), { headers: { 'content-type': 'application/json' } }); };
  globalThis.location.hash = '#book/1/kommentare/t';
  const jump = c._applyHash();
  await wait(5);
  const click = c[toggleOf('figuren')]();
  await Promise.all([jump, click]);
  globalThis.fetch = before;
  assert.deepEqual(open(c), ['figuren']);
});

test('Sprung überholt einen älteren Klick und scheitert selbst: Übersicht statt leerer Fläche', async () => {
  const resetPage = { resetPage() { this.currentPage = null; this.showEditorCard = false; } };
  for (const hash of ['#book/2/plot', '#book/2/page/99']) {
    let toBook = false;
    const c = mk({ figuren: 30 }, { ...resetPage, loadPages: async () => { toBook = true; await wait(60); } });
    const ensure = c._ensurePartial;
    c._ensurePartial = async (n) => (n === 'plot' ? false : ensure(n));
    if (hash.includes('page')) c.$store.nav.pages = [];
    const click = c[toggleOf('figuren')]();
    await wait(5);
    globalThis.location.hash = hash;
    await c._applyHash();
    await click;
    assert.equal(toBook, true);
    assert.deepEqual(open(c), ['bookoverview'], hash);
  }
});

test('Kapitelbewertung: ein Klick während des Speicherns wird vom älteren Schliessen nicht überholt', async () => {
  const { registerUnsaved } = await import('../../public/js/unsaved.js');
  let release;
  const gate = new Promise((r) => { release = r; });
  let dirty = true;
  const off = registerUnsaved({ dirty: () => dirty, save: async () => { await gate; dirty = false; } });
  try {
    const c = mk();
    c.showKapitelReviewCard = true;
    const closing = c.toggleKapitelReviewCard();
    await wait(5);
    await c.openKapitelReviewForChapter(5);
    release();
    await closing;
    assert.equal(c.showKapitelReviewCard, true);
  } finally { off(); }
});

test('Start mit geöffneter .swbook: die initiale Buch-Landung schliesst den Import nicht', async () => {
  const c = mk();
  c._hashInitialized = false;
  c._initialApplyDone = false;
  c.showFolderImportCard = true;
  globalThis.location.hash = '#book/1';
  await c._applyHash();
  assert.equal(c.showFolderImportCard, true);
  assert.equal(c.showBookOverviewCard, false);
  assert.equal(globalThis.location.hash, '#import');
});

test('Start ausserhalb eines Buchs, danach ins Buch: die offene Karte geht zu', async () => {
  const c = mk({}, { _initialApplyDone: false, _restoreBookPrefs() {} });
  c.showMyStatsCard = true;
  globalThis.location.hash = '#book/1';
  await c._applyHash();
  assert.deepEqual(open(c), ['bookoverview']);
});

test('Zwei schnelle Sprünge: der Fehlschlag des älteren nimmt den neuen Sprungfilter nicht weg', async () => {
  const { watchFilterScopes } = await import('../../public/js/filter-persist.js');
  const previousDocument = globalThis.document;
  const previousRaf = globalThis.requestAnimationFrame;
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
  globalThis.requestAnimationFrame = () => 0;
  try {
    const c = mk();
    c.$store.catalogUi = filters();
    watchFilterScopes({ $watch() {} }, c.$store.catalogUi, [{
      scope: 'figurenFilters', key: 'figurenFilters', flag: 'showFiguresCard',
      defaults: { kapitelId: '', seiteId: '', suche: '', typ: '', sort: '', vorschlaege: '', ohneRand: '' },
    }], { email: () => 'a@example.ch', bookId: () => '1' });
    let release;
    const gate = new Promise((r) => { release = r; });
    let calls = 0;
    c.toggleFiguresCard = async function () {
      calls += 1;
      if (calls === 1) return false;
      await gate;
      this.showFiguresCard = true;
    };
    const first = c.openFigurMitKapitel(1, 10);
    const second = c.openFigurMitKapitel(2, 20);
    await first;
    release();
    await second;
    assert.equal(c.$store.catalogUi.figurenFilters.kapitelId, 20);
    assert.equal(c.$store.catalogUi.selectedFigurId, 2);
  } finally {
    if (previousDocument) globalThis.document = previousDocument; else delete globalThis.document;
    if (previousRaf) globalThis.requestAnimationFrame = previousRaf; else delete globalThis.requestAnimationFrame;
  }
});

test('Überholter Abschnitt erholt sich: auch Nachlade-Pipeline und Abschnitts-Events laufen', async () => {
  const { registerUnsaved } = await import('../../public/js/unsaved.js');
  const previousDocument = globalThis.document;
  const previousFetch = globalThis.fetch;
  globalThis.document = { querySelector: () => null };
  globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  const c = mk({ 'editor-notebook': 40 });
  const pages = c.$store.nav.pages;
  const badges = [];
  const figures = [];
  const histories = [];
  Object.assign(c, {
    currentPage: pages[0], showEditorCard: true, renderedPageHtml: '<p>A</p>', originalHtml: '<p>A</p>',
    resetPage() { this.currentPage = null; this.originalHtml = null; },
    _loadPageBadgeCounts: (id) => badges.push(id),
    loadChapterFigures: () => figures.push('called'),
    loadPageHistory: async (id) => { histories.push(id); },
    _loadCurrentPageContent: async function (p) {
      this.pageContentLoading = true;
      this.originalHtml = `<p>${p.id}</p>`;
      this.renderedPageHtml = `<p>${p.id}</p>`;
      this.pageContentLoading = false;
      return true;
    },
  });
  const b = pages[1];
  const opening = c.selectPage(b);
  await wait(5);
  const off = registerUnsaved({ dirty: () => true });
  const previousApp = globalThis.window.__app;
  globalThis.window.__app = c;
  c.appConfirm = async () => false; // jüngerer Klick bricht ab und überholt trotzdem die Nav-Nummer
  try {
    assert.equal(await c.selectPage(pages[0]), false);
    await opening;
  } finally {
    off();
    globalThis.window.__app = previousApp;
    if (previousDocument) globalThis.document = previousDocument; else delete globalThis.document;
    globalThis.fetch = previousFetch;
  }
  assert.equal(c.currentPage?.id, b.id);
  assert.equal(c.renderedPageHtml, `<p>${b.id}</p>`);
  assert.deepEqual(badges, [b.id]);
  assert.deepEqual(figures, ['called']);
  assert.deepEqual(histories, [b.id]);
  assert.ok(events.some(e => e.detail?.pageId === b.id), 'PAGE_OPENED wird ausgelöst');
});

test('Älterer Sprung scheitert nach dem neuen: die neuere Zeilenauswahl bleibt', async () => {
  const { watchFilterScopes } = await import('../../public/js/filter-persist.js');
  const previousDocument = globalThis.document;
  const previousRaf = globalThis.requestAnimationFrame;
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
  globalThis.requestAnimationFrame = () => 0;
  try {
    const c = mk();
    c.$store.catalogUi = filters();
    watchFilterScopes({ $watch() {} }, c.$store.catalogUi, [{
      scope: 'figurenFilters', key: 'figurenFilters', flag: 'showFiguresCard',
      defaults: { kapitelId: '', seiteId: '', suche: '', typ: '', sort: '', vorschlaege: '', ohneRand: '' },
    }], { email: () => 'a@example.ch', bookId: () => '1' });
    let release;
    const gate = new Promise((r) => { release = r; });
    let calls = 0;
    c.toggleFiguresCard = async function () {
      calls += 1;
      if (calls === 1) { await gate; return false; }
      this.showFiguresCard = true;
    };
    const first = c.openFigurMitKapitel(1, 10);
    await wait(1);
    await c.openFigurMitKapitel(2, 20);
    release();
    await first;
    assert.equal(c.$store.catalogUi.selectedFigurId, 2);
    assert.equal(c.$store.catalogUi.figurenFilters.kapitelId, 20);
  } finally {
    if (previousDocument) globalThis.document = previousDocument; else delete globalThis.document;
    if (previousRaf) globalThis.requestAnimationFrame = previousRaf; else delete globalThis.requestAnimationFrame;
  }
});

test('Zwei Song-Sprünge: auch der ältere Fehlschlag räumt nur seinen eigenen Filter', async () => {
  const { watchFilterScopes, persistFilterScope } = await import('../../public/js/filter-persist.js');
  const { songsMethods } = await import('../../public/js/book/songs.js');
  const previousDocument = globalThis.document;
  const previousRaf = globalThis.requestAnimationFrame;
  const previousCSS = globalThis.CSS;
  const previousStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], visibilityState: 'visible' };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.CSS = { escape: (s) => String(s) };
  globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k) };
  try {
    const c = mk();
    const spec = { scope: 'songsFilters', key: 'songsFilters', flag: 'showSongsCard',
      defaults: { figurId: '', kapitelId: '', genre: '', kontextTyp: '', art: '', suche: '' } };
    c.$store.catalogUi.songsFilters = { ...spec.defaults, genre: 'pop' };
    persistFilterScope(c.$store.catalogUi, spec, 'a@example.ch', '1');
    watchFilterScopes({ $watch() {} }, c.$store.catalogUi, [spec], { email: () => 'a@example.ch', bookId: () => '1' });
    let release;
    const gate = new Promise((r) => { release = r; });
    let calls = 0;
    c.toggleSongsCard = async function () {
      calls += 1;
      if (calls === 1) { await gate; return false; }
      this.showSongsCard = true;
    };
    const first = songsMethods.openSongById.call(c, 's1');
    await wait(1);
    const second = songsMethods.openSongById.call(c, 's2');
    release();
    await Promise.all([first, second]);
    assert.equal(c.$store.catalogUi.songsFilters.genre, '');
    assert.equal(c.$store.catalogUi.selectedSongId, 's2');
  } finally {
    if (previousDocument) globalThis.document = previousDocument; else delete globalThis.document;
    if (previousRaf) globalThis.requestAnimationFrame = previousRaf; else delete globalThis.requestAnimationFrame;
    if (previousCSS) globalThis.CSS = previousCSS; else delete globalThis.CSS;
    globalThis.localStorage = previousStorage;
  }
});

test('Kommentar- und Suchsprung in die offene Karte überholen den Wechsel, der noch lädt', async () => {
  const { openShareLinkComments } = await import('../../public/js/cards/share-link-comments.js');
  const { activateSearchHit } = await import('../../public/js/cards/search-hit.js');
  for (const [flag, partial, go] of [
    ['showBookEditorCard', 'bucheditor', (c) => openShareLinkComments(c, { kind: 'book', token: 't' })],
    ['showIdeenBoardCard', 'ideen-board', (c) => activateSearchHit(c, { kind: 'idea', entity_id: 1, book_id: 1 })],
  ]) {
    const c = mk({ figuren: 30 });
    globalThis.window.__app = c;
    globalThis.Alpine = { store: (n) => c.$store[n] };
    c[flag] = true;
    const slow = c[toggleOf('figuren')]();
    await wait(5);
    await go(c);
    await slow;
    assert.equal(c[flag], true, partial);
    assert.equal(c.showFiguresCard, false);
  }
});
