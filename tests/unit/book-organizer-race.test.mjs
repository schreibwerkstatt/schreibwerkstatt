// Buchorganizer: Buchwechsel mitten in einer Mutation (Verlauf, Bearbeitungsstand),
// Seiten-ID-Umschreibung nach Papierkorb-Restore, Speicher-Sperre erst nach der
// Lösch-Rückfrage, Drop-Indizes ohne die Leer-Zeile.
// Ergänzt book-organizer.test.mjs und book-organizer-guards.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const navStore = { tree: [], pages: [], books: [], selectedBookId: 7 };
const badgesStore = { editStatus: {}, editStatusChain: ['entwurf', 'fertig'] };
const statusCalls = [];
const rootStub = {
  tokEsts: {},
  t: (k) => k,
  tn: (k, n) => `${k}:${n}`,
  setStatus(...args) { statusCalls.push(args); },
  _refreshChapterStats() {},
  _rebuildTreeOrderMaps() {},
  _bookDone: () => false,
  _insertCreatedPageIntoTree() {},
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
const { viewMethods } = await import('../../public/js/book-organizer/view.js');
const { redaktionMethods } = await import('../../public/js/book-organizer/redaktion.js');
const { contentRepo } = await import('../../public/js/repo/content.js');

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
    async _rerender() {},
    async _reattachSortables() {},
    _signalXrefsChanged() {},
    _invalidateDiaryCache() {},
  }, persistMethods, mirrorMethods, dndMethods, viewMethods, historyMethods, crudMethods, redaktionMethods, extra);
}

function seedWork(card) {
  card.workTree = [
    { id: 1, name: 'Eins', depth: 1, parent_id: null, subchapters: [], pages: [
      { id: 101, name: 'A', chapter_id: 1 },
      { id: 102, name: 'B', chapter_id: 1 },
    ] },
    { id: 2, name: 'Zwei', depth: 1, parent_id: null, subchapters: [], pages: [] },
  ];
  card.soloPages = [];
}

function resetBook() { navStore.selectedBookId = 7; navStore.tree = []; navStore.pages = []; }

test('Neues Kapitel: Buchwechsel waehrend des Erst-Abschnitts → kein Verlaufsschritt', async () => {
  const card = makeCard();
  seedWork(card);
  rootStub.appPrompt = async () => 'Neu';
  rootStub._bookUsesSingleSectionChapters = () => true;
  const orig = { createChapter: contentRepo.createChapter, createPage: contentRepo.createPage };
  const pages = [];
  // Der Wechsel kommt waehrend des zweiten Requests (Erst-Abschnitt).
  card._mirrorCreatedChapter = () => {};
  contentRepo.createChapter = async () => ({ id: 60, name: 'Neu' });
  contentRepo.createPage = async (body) => { pages.push(body); navStore.selectedBookId = 8; return { id: 600 }; };
  try {
    await card.createChapter();
    assert.equal(pages.length, 1);
    assert.equal(card._undoStack.length, 0, 'kein Schritt im Verlauf des neuen Buchs');
  } finally {
    Object.assign(contentRepo, orig);
    delete rootStub.appPrompt;
    delete rootStub._bookUsesSingleSectionChapters;
    resetBook();
  }
});

test('Abschnitt loeschen: Buchwechsel waehrend des Loeschens → kein Verlaufsschritt', async () => {
  const card = makeCard();
  seedWork(card);
  rootStub.confirmDeletePage = async () => true;
  rootStub.deletePageById = async () => { navStore.selectedBookId = 8; return true; };
  try {
    await card.deletePage(101);
    assert.equal(card._undoStack.length, 0);
  } finally {
    delete rootStub.confirmDeletePage;
    delete rootStub.deletePageById;
    resetBook();
  }
});

test('Abschnitt loeschen: Karte erst nach der Rueckfrage gesperrt', async () => {
  const card = makeCard();
  seedWork(card);
  const seen = [];
  rootStub.confirmDeletePage = async () => { seen.push(['confirm', card.organizerSaving]); return true; };
  rootStub.deletePageById = async (id, opts) => { seen.push(['delete', card.organizerSaving, opts.confirm]); return true; };
  try {
    await card.deletePage(101);
    assert.deepEqual(seen, [['confirm', false], ['delete', true, false]]);
    assert.equal(card._undoStack.at(-1).kind, 'delete-page');
  } finally {
    delete rootStub.confirmDeletePage;
    delete rootStub.deletePageById;
  }
});

test('Abschnitt loeschen: abgelehnte Rueckfrage sperrt nichts und loescht nichts', async () => {
  const card = makeCard();
  seedWork(card);
  let deletes = 0;
  rootStub.confirmDeletePage = async () => false;
  rootStub.deletePageById = async () => { deletes++; return true; };
  try {
    await card.deletePage(101);
    assert.equal(deletes, 0);
    assert.equal(card.organizerSaving, false);
    assert.equal(card._undoStack.length, 0);
  } finally {
    delete rootStub.confirmDeletePage;
    delete rootStub.deletePageById;
  }
});

test('_remapPageId schreibt auch den Erst-Abschnitt eines create-chapter um', () => {
  const card = makeCard();
  card._undoStack = [{ kind: 'create-chapter', id: 2, name: 'Zwei', pageId: 201 }];
  card._remapPageId(201, 9001);
  assert.equal(card._undoStack[0].pageId, 9001);
});

test('create-chapter-Undo nach Restore des Erst-Abschnitts ist nicht faelschlich «hat Inhalt»', () => {
  const card = makeCard();
  card.workTree = [{ id: 2, name: 'Zwei', depth: 1, parent_id: null, subchapters: [],
    pages: [{ id: 9001, name: 'Zwei', chapter_id: 2 }] }];
  const rec = { kind: 'create-chapter', id: 2, name: 'Zwei', pageId: 201 };
  card._undoStack = [rec];
  card._remapPageId(201, 9001);
  assert.equal(card._historyStaleReason(rec, 'undo'), null);
});

test('Bearbeitungsstand: Buchwechsel waehrend des PUT → Map und Fassungs-Rueckfrage unberuehrt', async () => {
  const origFetch = globalThis.fetch;
  let offered = 0;
  rootStub.offerSnapshotIfBookDone = async () => { offered++; };
  badgesStore.editStatus = {};
  globalThis.fetch = async () => {
    navStore.selectedBookId = 8;
    return new Response(JSON.stringify({ entry: { status: 'fertig' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const card = makeCard();
    await card.setRedaktion(101, 'fertig');
    assert.deepEqual(badgesStore.editStatus, {});
    assert.equal(offered, 0);
    assert.deepEqual(card.redaktionSaving, {}, 'Zeile wieder frei');
  } finally {
    globalThis.fetch = origFetch;
    delete rootStub.offerSnapshotIfBookDone;
    resetBook();
  }
});

test('Unterkapitel: Buchwechsel waehrend des Erst-Abschnitts → kein Verlaufsschritt', async () => {
  const card = makeCard();
  seedWork(card);
  navStore.tree = card.workTree.map(c => ({ type: 'chapter', id: c.id, name: c.name, depth: 1, parent_id: null, solo: false, pages: [] }));
  rootStub.appPrompt = async () => 'Teil';
  rootStub._bookUsesSingleSectionChapters = () => true;
  const orig = { createChapter: contentRepo.createChapter, createPage: contentRepo.createPage };
  contentRepo.createChapter = async () => ({ id: 61, name: 'Teil' });
  contentRepo.createPage = async () => { navStore.selectedBookId = 8; return { id: 610 }; };
  try {
    await card.createSubchapter(1);
    assert.equal(card._undoStack.length, 0);
  } finally {
    Object.assign(contentRepo, orig);
    delete rootStub.appPrompt;
    delete rootStub._bookUsesSingleSectionChapters;
    resetBook();
  }
});

test('Abschnitt umbenennen invalidiert den Baum-Cache des Buchs', async () => {
  const card = makeCard();
  seedWork(card);
  const calls = [];
  const orig = contentRepo.updatePage;
  contentRepo.updatePage = async (id, body, opts) => { calls.push({ id, body, opts }); };
  card._rebuildOrderMaps = () => {};
  try {
    assert.equal(await card._doRenamePage(102, 'B2', null), true);
    assert.deepEqual(calls, [{ id: 102, body: { name: 'B2' }, opts: { bookId: 7 } }]);
  } finally {
    contentRepo.updatePage = orig;
  }
});

// Sortables old/newIndex zaehlt jedes Geschwister ausser <template>, also auch
// die ausgeblendete Leer-Zeile am Listenende. Massgeblich ist der Draggable-Index.
test('Abschnitt hinter die Leer-Zeile der eigenen Liste ziehen speichert nichts', async () => {
  const card = makeCard();
  seedWork(card);
  let persisted = 0;
  card._persistOrder = async () => { persisted++; return true; };
  const from = { dataset: { chapterId: '1' }, children: [], insertBefore() {} };
  const item = { parentNode: from, tagName: 'LI', dataset: { pageId: '102' }, removeAttribute() {} };
  await card._onPageDrop({ item, from, to: from, oldIndex: 1, newIndex: 2,
    oldDraggableIndex: 1, newDraggableIndex: 1, originalEvent: { type: 'pointerup' } });
  assert.equal(persisted, 0);
});

test('Abschnitt verschieben nimmt den Draggable-Index als Zielposition', async () => {
  const card = makeCard();
  seedWork(card);
  card._persistOrder = async () => true;
  const from = { dataset: { chapterId: '1' }, children: [], insertBefore() {} };
  const item = { parentNode: from, tagName: 'LI', dataset: { pageId: '102' }, removeAttribute() {} };
  await card._onPageDrop({ item, from, to: from, oldIndex: 1, newIndex: 5,
    oldDraggableIndex: 1, newDraggableIndex: 0, originalEvent: { type: 'pointerup' } });
  assert.deepEqual(card.workTree[0].pages.map(p => p.id), [102, 101]);
});

test('Kapitel nicht leer: Zaehltext ueber tn()', async () => {
  const card = makeCard();
  card.workTree = [{ id: 1, name: 'Eins', depth: 1, parent_id: null,
    subchapters: [{ id: 11, name: 'Sub', depth: 2, parent_id: 1, subchapters: [], pages: [] }],
    pages: [{ id: 101, name: 'A', chapter_id: 1 }] }];
  statusCalls.length = 0;
  await card.deleteChapter(1);
  assert.equal(statusCalls[0][0], 'bookOrganizer.chapterNotEmpty:1');
});

// Startseite mitten in einer Speicherung: `view:reset` leert den Workstate, das
// Buch bleibt gewaehlt. Der Mirror darf den geleerten Stand nicht in den Seitenbaum
// spiegeln; die gespeicherte Ordnung kommt per Neuladen.
test('Karten-Reset waehrend Order-PUT (gleiches Buch): Seitenbaum bleibt, danach frisch laden', async () => {
  const card = makeCard({ soloPages: [{ id: 900, name: 'Solo', chapter_id: 0 }] });
  let mirrored = 0, loads = 0;
  card._applyMirror = async () => { mirrored++; };
  let release;
  const gate = new Promise(r => { release = r; });
  const orig = contentRepo.saveOrder;
  contentRepo.saveOrder = async () => { await gate; return {}; };
  rootStub.loadPages = async () => { loads++; };
  try {
    const run = card._persistOrder({ mirror: 'both' });
    card._leaveSaving();
    card.soloPages = [];
    assert.equal(card.organizerSaving, false);
    release();
    assert.equal(await run, false);
    assert.equal(mirrored, 0);
    assert.equal(loads, 1);
  } finally {
    contentRepo.saveOrder = orig;
    delete rootStub.loadPages;
  }
});

test('Zwei ueberlappende Speicherungen: Sperre haelt und Neuaufbau wartet bis zur letzten', async () => {
  const card = makeCard();
  let renders = 0;
  card._rerender = async function () { renders++; this._rerenderPending = false; };
  const gates = [];
  const hold = () => new Promise(r => gates.push(r));
  const a = card._runMutation(hold);
  const b = card._runMutation(hold);
  await card._requestRerender();
  gates[0]();
  await a;
  assert.equal(card.organizerSaving, true);
  assert.equal(renders, 0);
  gates[1]();
  await b;
  assert.equal(card.organizerSaving, false);
  assert.equal(renders, 1);
});

test('Speicherung von vor dem Reset gibt die Sperre einer neueren nicht frei', async () => {
  const card = makeCard();
  rootStub.loadPages = async () => {};
  const gates = [];
  const hold = () => new Promise(r => gates.push(r));
  try {
    const a = card._runMutation(hold);
    card._leaveSaving();
    const b = card._runMutation(hold);
    gates[0]();
    await a;
    assert.equal(card.organizerSaving, true);
    gates[1]();
    assert.equal(await b, true);
    assert.equal(card.organizerSaving, false);
  } finally { delete rootStub.loadPages; }
});
