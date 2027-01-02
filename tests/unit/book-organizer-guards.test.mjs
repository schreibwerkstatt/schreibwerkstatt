// Buchorganizer: Schutz des Zugs (Neuaufbau mitten im Ziehen, Drop waehrend
// einer Speicherung), Tastatur-Umbau im Namensfeld, Ein-Abschnitt-Regel bei
// aktiver Suche, Spiegelung neu angelegter Eintraege, Bearbeitungsstand-Fehler.
// Ergaenzt tests/unit/book-organizer.test.mjs (Snapshot, Mirror, History).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const navStore = { tree: [], pages: [], books: [], selectedBookId: 7 };
const badgesStore = { editStatus: {}, editStatusChain: ['entwurf', 'fertig'] };
const statusCalls = [];
const rootStub = {
  tokEsts: {},
  t: (k) => k,
  setStatus(...args) { statusCalls.push(args); },
  _refreshChapterStats() {},
  _rebuildTreeOrderMaps() {},
  _bookDone: () => false,
  insertedPages: [],
  _insertCreatedPageIntoTree(item, created) { this.insertedPages.push({ item, created }); },
};
globalThis.Alpine = {
  store: (n) => (n === 'nav' ? navStore : n === 'badges' ? badgesStore : { uiLocale: 'de' }),
};
globalThis.window = { __app: rootStub, dispatchEvent() {}, Alpine: globalThis.Alpine };

const { persistMethods } = await import('../../public/js/book-organizer/persist.js');
const { mirrorMethods } = await import('../../public/js/book-organizer/mirror.js');
const { dndMethods } = await import('../../public/js/book-organizer/dnd.js');
const { historyMethods } = await import('../../public/js/book-organizer/history.js');
const { crudMethods } = await import('../../public/js/book-organizer/crud.js');
const { makeChapterItem } = await import('../../public/js/book/tree/mutate.js');
const { viewMethods } = await import('../../public/js/book-organizer/view.js');
const { redaktionMethods } = await import('../../public/js/book-organizer/redaktion.js');

function makeCard(extra = {}) {
  return Object.assign({
    workTree: [],
    soloPages: [],
    chapterOpen: {},
    organizerSearch: '',
    organizerSaving: false,
    organizerStatus: '',
    redaktionEnabled: true,
    redaktionSaving: {},
    _sortables: [],
    _memos: {},
    _undoStack: [],
    _redoStack: [],
    _inHistoryFlight: false,
    _historyEpoch: 0,
    _dragActive: false,
    _rerenderPending: false,
    _redaktionPending: false,
    async $nextTick() {},
  }, persistMethods, mirrorMethods, dndMethods, viewMethods, historyMethods, crudMethods, redaktionMethods, extra);
}

// Workstate: Kapitel 1 „Eins" (Seiten 101, 102, 103), Kapitel 2 „Zwei" (201),
// Kapitel 3 „Drei" (leer).
function seedWork(card) {
  card.workTree = [
    { id: 1, name: 'Eins', depth: 1, parent_id: null, subchapters: [], pages: [
      { id: 101, name: 'Zürich', chapter_id: 1 },
      { id: 102, name: 'Bern', chapter_id: 1 },
      { id: 103, name: 'Basel', chapter_id: 1 },
    ] },
    { id: 2, name: 'Zwei', depth: 1, parent_id: null, subchapters: [], pages: [
      { id: 201, name: 'Zwei', chapter_id: 2 },
    ] },
    { id: 3, name: 'Drei', depth: 1, parent_id: null, subchapters: [], pages: [] },
  ];
  card.soloPages = [];
}

// Minimaler DOM-Ersatz fuer revertSortable: Quell-Liste mit Kindern und ein
// Item, das SortableJS schon in eine andere Liste gehaengt hat.
function fakeDragEvt({ originalEvent = { type: 'pointerup' }, pageId = 101, chapterId } = {}) {
  const inserted = [];
  const from = { dataset: { chapterId: '1' }, children: [], insertBefore(item, ref) { inserted.push({ item, ref }); item.parentNode = from; } };
  const to = { dataset: { chapterId: '2' }, children: [] };
  const item = { parentNode: to, previousElementSibling: null, tagName: 'LI',
    dataset: chapterId != null ? { chapterId: String(chapterId) } : { pageId: String(pageId) },
    removeAttribute() {} };
  return { evt: { item, from, to, oldIndex: 0, newIndex: 0, originalEvent }, inserted };
}

test('Drop waehrend einer Speicherung nimmt den DOM-Move trotzdem zurueck', async () => {
  const card = makeCard({ organizerSaving: true });
  seedWork(card);
  const { evt, inserted } = fakeDragEvt();
  await card._onPageDrop(evt);
  assert.equal(inserted.length, 1, 'Knoten zurueck in die Quell-Liste');
  assert.deepEqual(card.workTree[0].pages.map(p => p.id), [101, 102, 103], 'Modell unveraendert');
});

test('Kapitel-Drop mit Abschnitt im evt (falsche Gruppe) revertiert vor dem Abbruch', async () => {
  const card = makeCard();
  seedWork(card);
  const { evt, inserted } = fakeDragEvt({ pageId: 101 });
  await card._onChapterDrop(evt);
  assert.equal(inserted.length, 1);
});

test('Zug-Ende aus destroy() (ohne originalEvent) revertiert und speichert nicht', () => {
  const card = makeCard({ _dragActive: true });
  seedWork(card);
  let dropped = 0;
  const { evt, inserted } = fakeDragEvt({ originalEvent: null });
  card._onSortableEnd(evt, () => { dropped++; });
  assert.equal(dropped, 0);
  assert.equal(inserted.length, 1);
  assert.equal(card._dragActive, false);
});

test('Zug-Ende vom Loslassen ruft den Drop-Handler', () => {
  const card = makeCard({ _dragActive: true });
  let dropped = 0;
  const { evt } = fakeDragEvt();
  card._onSortableEnd(evt, () => { dropped++; });
  assert.equal(dropped, 1);
});

test('Neuaufbau von aussen wartet, bis der Zug vorbei ist', async () => {
  const card = makeCard({ _dragActive: true });
  let renders = 0;
  card._rerender = async function () { renders++; this._rerenderPending = false; };
  await card._requestRerender();
  assert.equal(renders, 0, 'waehrend des Zugs nur vorgemerkt');
  const { evt } = fakeDragEvt();
  card._onSortableEnd(evt, () => {});
  await Promise.resolve();
  assert.equal(renders, 1, 'am Zug-Ende nachgeholt');
});

test('Neuaufbau von aussen wartet, solange der Griff gedrueckt ist; nach einem Zug holt ihn erst das Zug-Ende nach', async () => {
  const card = makeCard({ _dragPressed: true });
  let renders = 0;
  card._rerender = async function () { renders++; this._rerenderPending = false; };
  await card._requestRerender();
  assert.equal(renders, 0, 'gedrueckt: nur vorgemerkt');
  card._onSortableUnchoose(fakeDragEvt().evt);
  await Promise.resolve();
  assert.equal(renders, 1, 'losgelassen ohne Zug: nachgeholt');

  Object.assign(card, { _dragPressed: true, _dragActive: true });
  await card._requestRerender();
  card._onSortableUnchoose(fakeDragEvt().evt);
  await Promise.resolve();
  assert.equal(renders, 1, 'Zug noch nicht zu Ende');
  card._onSortableEnd(fakeDragEvt().evt, () => {});
  await Promise.resolve();
  assert.equal(renders, 2);
});

test('Neuaufbau von aussen wartet das Ende einer Speicherung ab', async () => {
  const card = makeCard();
  let renders = 0;
  card._rerender = async function () { renders++; this._rerenderPending = false; };
  let release;
  const gate = new Promise(r => { release = r; });
  const running = card._runMutation(async () => {
    await card._requestRerender({ redaktion: true });
    assert.equal(renders, 0, 'waehrend organizerSaving nur vorgemerkt');
    await gate;
  });
  let redaktionLoads = 0;
  card.loadRedaktion = () => { redaktionLoads++; };
  release();
  assert.equal(await running, true);
  assert.equal(renders, 1);
  assert.equal(redaktionLoads, 1);
});

test('Sortables sind waehrend einer Speicherung gesperrt', () => {
  const opts = [];
  const card = makeCard({ organizerSaving: true, _sortables: [{ option: (k, v) => opts.push([k, v]) }] });
  card._refreshSortableDisabled();
  assert.deepEqual(opts, [['disabled', true]]);
  opts.length = 0;
  card.organizerSaving = false;
  card._refreshSortableDisabled();
  assert.deepEqual(opts, [['disabled', false]]);
});

test('Suche faltet Akzente und Gross-/Kleinschreibung wie der Seitenbaum', () => {
  const card = makeCard({ organizerSearch: 'zurich' });
  seedWork(card);
  const hit = card.filteredWorkTree();
  assert.deepEqual(hit.map(c => c.id), [1]);
  assert.deepEqual(hit[0].pages.map(p => p.id), [101]);
});

test('Ein-Abschnitt-Regel misst bei aktiver Suche am ganzen Kapitel', () => {
  const card = makeCard({ organizerSearch: 'zurich' });
  seedWork(card);
  const filtered = card.filteredWorkTree()[0]; // Kopie mit nur einem Treffer
  assert.equal(filtered.pages.length, 1);
  assert.equal(card.isSingleSectionChapter(filtered), false);
  assert.equal(card.canDeleteChapter(filtered), false);
  assert.equal(card.deleteChapterTipKey(filtered), 'bookOrganizer.deleteChapterNotEmptyHint');
  assert.equal(card.singleSectionNameDiffers(filtered), false);
});

test('Ein-Abschnitt- und leeres Kapitel bleiben loeschbar', () => {
  const card = makeCard();
  seedWork(card);
  assert.equal(card.canDeleteChapter(card.workTree[1]), true);
  assert.equal(card.deleteChapterTipKey(card.workTree[1]), 'bookOrganizer.deleteSingleChapter');
  assert.equal(card.canDeleteChapter(card.workTree[2]), true);
  assert.equal(card.deleteChapterTipKey(card.workTree[2]), 'bookOrganizer.deleteChapter');
});

test('Neu hinzugekommene Kapitel starten offen (Drop-Ziel), Ein-Abschnitt-Kapitel zu', () => {
  const card = makeCard({ chapterOpen: { 1: false } });
  seedWork(card);
  card._recomputeInitialOpenState();
  assert.equal(card.chapterOpen[1], false, 'User-Zustand bleibt');
  assert.equal(card.chapterOpen[2], false, 'Ein-Abschnitt-Kapitel zu');
  assert.equal(card.chapterOpen[3], true, 'neues leeres Kapitel offen');
});

test('moveChapterBy / movePageBy verschieben um eine Position und zeichnen auf', async () => {
  const card = makeCard();
  seedWork(card);
  const persisted = [];
  card._persistOrder = async (o) => { persisted.push(o); return true; };
  assert.equal(await card.moveChapterBy(2, -1), true);
  assert.deepEqual(card.workTree.map(c => c.id), [2, 1, 3]);
  assert.equal(await card.moveChapterBy(2, -1), false, 'am Rand no-op');
  assert.equal(await card.movePageBy(103, -1), true);
  assert.deepEqual(card._findChapter(1).node.pages.map(p => p.id), [101, 103, 102]);
  assert.equal(await card.movePageBy(101, -1), false);
  assert.deepEqual(persisted.map(o => o.mirror), ['chapters', 'pages']);
  assert.deepEqual(persisted[1].affectedChapters, [1]);
  assert.equal(card._undoStack.length, 2);
});

test('Tastatur-Umbau gesperrt bei aktiver Suche', async () => {
  const card = makeCard({ organizerSearch: 'x' });
  seedWork(card);
  card._persistOrder = async () => { throw new Error('darf nicht speichern'); };
  assert.equal(await card.moveChapterBy(2, -1), false);
  assert.equal(await card.movePageBy(102, 1), false);
});

function key(k, mods = {}) {
  const ev = { key: k, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false,
    target: { blur() {}, focus() {} },
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...mods };
  return ev;
}

test('Alt+Shift+Pfeile im Kapitelfeld bauen um, Tab bleibt Fokuswechsel', async () => {
  const card = makeCard({ _cardEl: { querySelector: () => null } });
  seedWork(card);
  const calls = [];
  card.demoteChapter = async (id) => { calls.push(['demote', id]); };
  card.promoteChapter = async (id) => { calls.push(['promote', id]); };
  card.moveChapterBy = async (id, d) => { calls.push(['move', id, d]); return true; };

  const tab = key('Tab');
  card.onChapterKey(tab, 2);
  assert.equal(tab.defaultPrevented, false);
  assert.deepEqual(calls, []);

  const right = key('ArrowRight', { altKey: true, shiftKey: true });
  await card.onChapterKey(right, 2);
  assert.equal(right.defaultPrevented, true);
  await card.onChapterKey(key('ArrowUp', { altKey: true, shiftKey: true }), 2);
  assert.deepEqual(calls, [['demote', 2], ['move', 2, -1]]);

  const plainArrow = key('ArrowUp', { altKey: true });
  card.onChapterKey(plainArrow, 2);
  assert.equal(plainArrow.defaultPrevented, false, 'nur Alt+Shift');
});

test('Alt+Shift+↑/↓ im Abschnittsfeld verschiebt, ←/→ nicht', async () => {
  const card = makeCard({ _cardEl: { querySelector: () => null } });
  const calls = [];
  card.movePageBy = async (id, d) => { calls.push([id, d]); return true; };
  await card.onPageKey(key('ArrowDown', { altKey: true, shiftKey: true }), 102);
  const lr = key('ArrowLeft', { altKey: true, shiftKey: true });
  card.onPageKey(lr, 102);
  assert.deepEqual(calls, [[102, 1]]);
  assert.equal(lr.defaultPrevented, false);
});

test('Neues Kapitel-Tree-Item traegt priority aus dem Server-Feld position', () => {
  const it = makeChapterItem({ id: 9, name: 'Neu', position: 4 });
  assert.equal(it.priority, 4);
});

test('Neue Seite im Kapitel laeuft ueber den Root-Helper des Seitenbaums', () => {
  navStore.tree = [{ type: 'chapter', id: 1, name: 'Eins', depth: 1, parent_id: null, solo: false, pages: [] }];
  navStore.pages = [];
  rootStub.insertedPages = [];
  const card = makeCard();
  card._mirrorCreatedPage({ id: 555, name: 'X', position: 3 }, 1);
  assert.equal(rootStub.insertedPages.length, 1);
  assert.equal(rootStub.insertedPages[0].item.id, 1);
});

test('Neue kapitellose Seite: priority gesetzt, hinter die bestehenden Solo-Seiten', () => {
  navStore.pages = [
    { id: 1, name: 'A', chapter_id: null, priority: 1 },
    { id: 2, name: 'B', chapter_id: 5, priority: 1 },
  ];
  navStore.tree = [{ type: 'chapter', id: 'solo-1', solo: true, pages: [navStore.pages[0]] },
    { type: 'chapter', id: 5, name: 'K', solo: false, pages: [navStore.pages[1]] }];
  const card = makeCard();
  card._mirrorCreatedPage({ id: 3, name: 'C', position: 2 }, 0);
  assert.deepEqual(navStore.pages.map(p => p.id), [1, 3, 2]);
  assert.equal(navStore.pages[1].priority, 2);
  assert.deepEqual(navStore.tree.map(it => it.id), ['solo-1', 'solo-3', 5]);
});

test('Bearbeitungsstand: Fehler geht ablaufend in die Statuszeile, Doppel-PUT gesperrt', async () => {
  const origFetch = globalThis.fetch;
  let puts = 0;
  globalThis.fetch = async () => { puts++; throw new TypeError('offline'); };
  try {
    statusCalls.length = 0;
    const card = makeCard();
    await card.setRedaktion(101, 'fertig');
    assert.equal(card.organizerStatus, '', 'kein klebender Karten-Status');
    assert.equal(statusCalls.length, 1);
    assert.equal(statusCalls[0][0], 'redaktion.saveFailed');
    assert.ok(statusCalls[0][2] > 0, 'Meldung laeuft ab');

    card.redaktionSaving = { 101: true };
    puts = 0;
    await card.setRedaktion(101, 'fertig');
    assert.equal(puts, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Order-PUT wartet laufende Umbenennungen ab (Rename ist Struktur-Write)', async () => {
  const { contentRepo } = await import('../../public/js/repo/content.js');
  const card = makeCard();
  const order = [];
  let finishRename;
  card._renamesInFlight = new Promise(r => { finishRename = () => { order.push('rename'); r(); }; });
  const origSave = contentRepo.saveOrder;
  contentRepo.saveOrder = async () => { order.push('order'); return { updated_at: 'x' }; };
  try {
    const saving = card._saveOrder(7, []);
    await Promise.resolve();
    assert.deepEqual(order, [], 'Order-PUT wartet');
    finishRename();
    await saving;
    assert.deepEqual(order, ['rename', 'order']);
  } finally {
    contentRepo.saveOrder = origSave;
  }
});

// Buchwechsel waehrend des Order-PUT: `book:changed` hat den Workstate schon
// geleert. Der Mirror liefe sonst damit gegen den Store des neuen Buchs.
test('Buchwechsel waehrend einer Speicherung: kein Mirror, keine Meldung, kein Reload', async () => {
  const { contentRepo } = await import('../../public/js/repo/content.js');
  const card = makeCard();
  seedWork(card);
  const mirrors = [];
  card._applyMirror = async (m) => { mirrors.push(m); };
  const loads = [];
  rootStub.loadPages = async () => { loads.push(1); };
  const origSave = contentRepo.saveOrder;
  contentRepo.saveOrder = async () => { navStore.selectedBookId = 8; return { updated_at: 'x' }; };
  statusCalls.length = 0;
  try {
    const ok = await card._persistOrder({ mirror: 'pages', affectedChapters: [1] });
    assert.equal(ok, false);
    assert.deepEqual(mirrors, []);
    assert.deepEqual(loads, []);
    assert.deepEqual(statusCalls, []);
  } finally {
    contentRepo.saveOrder = origSave;
    navStore.selectedBookId = 7;
    delete rootStub.loadPages;
  }
});

test('Umbenennung ueber einen Buchwechsel hinweg spiegelt nichts und zeichnet nichts auf', async () => {
  const { contentRepo } = await import('../../public/js/repo/content.js');
  const card = makeCard();
  seedWork(card);
  const mirrored = [];
  rootStub._mirrorChapterRename = (id) => mirrored.push(id);
  const orig = contentRepo.updateChapter;
  contentRepo.updateChapter = async () => { navStore.selectedBookId = 8; };
  try {
    card.onRenameChapter(3, { target: { value: 'Neu' } });
    await card._renamesInFlight;
    assert.deepEqual(mirrored, []);
    assert.equal(card._undoStack.length, 0);
    assert.equal(card._findChapter(3).node.name, 'Drei');
  } finally {
    contentRepo.updateChapter = orig;
    navStore.selectedBookId = 7;
    delete rootStub._mirrorChapterRename;
  }
});

// Ein Loeschweg fuer Kapitel (Root `deleteChapterById`): dort liegen Server-
// Call, Store-Pflege, Kapitel-Review-Auswahl und `chapter:removed`.
test('Leeres Kapitel loeschen laeuft ueber den Root-Helper und holt den Neuaufbau nach', async () => {
  const card = makeCard();
  seedWork(card);
  const seen = [];
  let rerenders = 0;
  card._rerender = async () => { rerenders++; };
  card._signalXrefsChanged = () => {};
  rootStub.deleteChapterById = async (id) => {
    seen.push({ id, saving: card.organizerSaving });
    await card._requestRerender(); // `chapter:removed`-Listener
    return true;
  };
  try {
    assert.equal(await card._deleteChapterRaw(3), true);
    assert.deepEqual(seen, [{ id: 3, saving: true }]);
    assert.equal(rerenders, 1, 'vorgemerkter Neuaufbau nach dem Loeschen');
    assert.equal(card.organizerSaving, false);
  } finally {
    delete rootStub.deleteChapterById;
  }
});

test('Unterkapitel im Ein-Abschnitt-Buch bekommt den gleichnamigen ersten Abschnitt', async () => {
  const { contentRepo } = await import('../../public/js/repo/content.js');
  const card = makeCard();
  seedWork(card);
  navStore.tree = card.workTree.map(c => ({ type: 'chapter', id: c.id, name: c.name, depth: 1, parent_id: null, solo: false, pages: [] }));
  navStore.pages = [];
  card._rerender = async () => {};
  card._reattachSortables = async () => {};
  card._signalXrefsChanged = () => {};
  rootStub.appPrompt = async () => 'Teil A';
  rootStub._bookUsesSingleSectionChapters = () => true;
  rootStub._invalidateDiaryCache = () => {};
  rootStub.insertedPages = [];
  const orig = { createChapter: contentRepo.createChapter, createPage: contentRepo.createPage };
  const pageBodies = [];
  contentRepo.createChapter = async () => ({ id: 50, name: 'Teil A', position: 1 });
  contentRepo.createPage = async (body) => { pageBodies.push(body); return { id: 500, name: body.name, chapter_id: body.chapter_id }; };
  try {
    await card.createSubchapter(1);
    assert.deepEqual(pageBodies.map(b => [b.name, b.chapter_id]), [['Teil A', 50]]);
    assert.equal(rootStub.insertedPages.length, 1, 'Spiegelung ueber den Root-Helper');
    assert.equal(card.chapterOpen[50], false, 'eine Zeile wie jedes Ein-Abschnitt-Kapitel');
    const rec = card._undoStack.at(-1);
    assert.deepEqual([rec.kind, rec.id, rec.pageId], ['create-chapter', 50, 500]);
  } finally {
    Object.assign(contentRepo, orig);
    delete rootStub.appPrompt;
    delete rootStub._bookUsesSingleSectionChapters;
    navStore.tree = [];
    navStore.pages = [];
  }
});

test('Ein-/Ausruecken ist bei aktiver Suche gesperrt (Knopf und Aufruf)', async () => {
  const card = makeCard();
  seedWork(card);
  card.workTree[0].subchapters = [{ id: 11, name: 'Sub', depth: 2, parent_id: 1, subchapters: [], pages: [] }];
  let persisted = 0;
  card._persistOrder = async () => { persisted++; return true; };
  card._reattachSortables = async () => {};
  card.organizerSearch = 'zz';
  assert.equal(card.canPromoteChapter(11), false);
  assert.equal(card.canDemoteChapter(2), false);
  await card.promoteChapter(11);
  await card.demoteChapter(2);
  assert.equal(persisted, 0);
  card.organizerSearch = '';
  assert.equal(card.canPromoteChapter(11), true);
  assert.equal(card.canDemoteChapter(2), true);
});

test('Verschieben in ein zugeklapptes Kapitel klappt es samt Vorfahren auf', async () => {
  const card = makeCard();
  seedWork(card);
  card.workTree[0].subchapters = [{ id: 11, name: 'Sub', depth: 2, parent_id: 1, subchapters: [], pages: [] }];
  card.chapterOpen = { 1: false, 11: false, 2: true, 3: true };
  card._persistOrder = async () => true;
  let reattached = 0;
  card._reattachSortables = async () => { reattached++; };
  card._cardRoot = () => null;
  await card.movePageToChapter(201, 11);
  assert.deepEqual(card._findChapter(11).node.pages.map(p => p.id), [201]);
  assert.equal(card.chapterOpen[11], true);
  assert.equal(card.chapterOpen[1], true);
  assert.equal(reattached, 1);
});

// Während der Rückfrage kommt der Live-Abgleich eines anderen Tabs an.
test('Kapitel löschen: neuer Inhalt während der Rückfrage bricht ab', async () => {
  const run = async (id, during) => {
    const c = makeCard();
    seedWork(c);
    const gone = [];
    c._deletePageRaw = async (pid) => { gone.push('p' + pid); return true; };
    c._deleteChapterRaw = async (cid) => { gone.push('c' + cid); return true; };
    c._clearHistory = () => {};
    const ask = async () => { during(c._findChapter(id).node); return true; };
    Object.assign(rootStub, { confirmDeleteSingleChapter: ask, confirmDeleteChapter: ask, tn: (k) => k });
    try { await c.deleteChapter(id); } finally {
      delete rootStub.confirmDeleteSingleChapter; delete rootStub.confirmDeleteChapter; delete rootStub.tn;
    }
    return gone;
  };
  assert.deepEqual(await run(2, () => {}), ['p201', 'c2']);
  assert.deepEqual(await run(2, (ch) => ch.pages.push({ id: 202, name: 'Neu', chapter_id: 2 })), []);
  assert.deepEqual(await run(3, () => {}), ['c3']);
  assert.deepEqual(await run(3, (ch) => ch.pages.push({ id: 301, name: 'Neu', chapter_id: 3 })), []);
});

test('Kapitel löschen im Seitenbaum: neuer Inhalt während der Rückfrage bricht ab', async () => {
  const { treeContextMenuMethods } = await import('../../public/js/book/tree-context-menu.js');
  const run = async (single, pages, during) => {
    const gone = [];
    const item = { id: 5, name: 'K', hasChildren: false, pages: [...pages] };
    const ask = async () => { during(item); return true; };
    await treeContextMenuMethods.pagetreeCtxDeleteChapter.call({
      actionMenuTarget: { single }, _pagetreeCtxChapterId: () => 5, canEdit: () => true, _findTreeChapter: () => item,
      confirmDeleteSingleChapter: ask, confirmDeleteChapter: ask, currentPage: null,
      deletePageById: async (id) => { gone.push('p' + id); return true; }, deleteChapterById: async (id) => { gone.push('c' + id); return true; },
    });
    return gone;
  };
  const add = (item) => item.pages.push({ id: 9 });
  assert.deepEqual(await run(true, [{ id: 8 }], () => {}), ['p8', 'c5']);
  assert.deepEqual(await run(true, [{ id: 8 }], add), []);
  assert.deepEqual(await run(false, [], () => {}), ['c5']);
  assert.deepEqual(await run(false, [], add), []);
});

test('Export öffnen bei schon offener Karte überholt einen noch ladenden Wechsel', async () => {
  const { treeContextMenuMethods } = await import('../../public/js/book/tree-context-menu.js');
  const app = { showExportCard: true, _navSeq: 3, _applyingHash: 0, _scrollToCardByKey() {} };
  await treeContextMenuMethods.openExportFor.call(app);
  assert.equal(app._navSeq, 4);
});
