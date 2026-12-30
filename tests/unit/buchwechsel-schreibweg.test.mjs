// Ein Schreiben, das erst nach dem Buchwechsel zurückkommt, darf den Stand des
// neuen Buchs nicht anfassen: Figuren-IDs (fig_N) und Kapitel-Zähler sehen in
// jedem Buch gleich aus.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const nav = { selectedBookId: '3', tree: [], pages: [] };
const catalog = {}, catalogUi = {}, badges = {};
const stores = { nav, catalog, catalogUi, badges };
const cards = {};
globalThis.Alpine = { store: (n) => stores[n] || {}, data: (n, f) => { cards[n] = f; } };
let confirm = async () => true;
const app = { t: (k) => k, tn: (k) => k, appConfirm: () => confirm() };
globalThis.__app = app;
let onFetch, urls;
globalThis.fetch = async (url, opts) => {
  urls.push(`${opts?.method || 'GET'} ${url}`);
  await onFetch?.();
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}), text: async () => '{}' };
};
const switchBook = () => {
  nav.selectedBookId = '4';
  catalog.figuren = [{ id: 'fig_1', stale: false, name: 'fremd' }];
  catalog.szenen = [{ id: 1, stale: true }, { id: 2, stale: true }];
};
beforeEach(() => {
  urls = []; onFetch = null; confirm = async () => true; nav.selectedBookId = '3';
  catalog.figuren = [{ id: 'fig_1', stale: true, name: 'alt' }];
  catalog.szenen = [{ id: 1, stale: true }];
  Object.assign(catalogUi, { figurenStatus: '', szenenFilters: {} });
});

const { figurenMethods } = await import('../../public/js/book/figuren.js');
const { orteMethods } = await import('../../public/js/book/orte.js');
const { registerSzenenCard } = await import('../../public/js/cards/szenen-card.js');
const { ideenBoardActions } = await import('../../public/js/book/ideen-board/actions.js');
registerSzenenCard();

const root = () => ({ ...figurenMethods, ...orteMethods, $store: stores, t: (k) => k, appConfirm: () => confirm(), appAlert() {}, _refreshZeitstrahlFallback() {}, loads: [] });

test('Verwaiste Figur: Wechsel während des Löschens lässt die gleichnamige ID des neuen Buchs stehen', async () => {
  const r = root();
  onFetch = switchBook;
  await r.deleteStaleFigur(catalog.figuren[0]);
  assert.deepEqual(urls, ['DELETE /figures/3/fig_1']);
  assert.equal(catalog.figuren.length, 1);
});

test('Verwaiste Figur, Szene, Schauplatz: Wechsel während der Rückfrage löscht nichts', async () => {
  confirm = async () => { switchBook(); return true; };
  await root().deleteStaleFigur({ id: 'fig_1', stale: true });
  nav.selectedBookId = '3';
  const c = cards.szenenCard();
  await c.deleteStale({ id: 1, stale: true });
  nav.selectedBookId = '3';
  await c.deleteAllStale();
  nav.selectedBookId = '3';
  await root().deleteOrt({ id: 'loc_1', stale: true, row_id: 9 });
  assert.deepEqual(urls, []);
});

test('Verwaiste Szenen: Antwort nach dem Wechsel filtert den Katalog des neuen Buchs nicht', async () => {
  onFetch = switchBook;
  await cards.szenenCard().deleteStale(catalog.szenen[0]);
  assert.equal(catalog.szenen.length, 2);
  nav.selectedBookId = '3';
  await cards.szenenCard().deleteAllStale();
  assert.equal(catalog.szenen.length, 2);
});

test('Ideen-Board: Zähler nur, solange der Bestand zum gewählten Buch gehört', async () => {
  const b = {
    ...ideenBoardActions, ideen: [], stages: [], rewrittenIds: [], _memos: {},
    _clearHistory() {}, _pruneSelection() {}, async _ensureBoardSortables() {},
    resetChatProposals() {}, _releasePickerPopover() {}, closeActionMenu() {}, _destroyBoardSortables() {},
  };
  await b.loadBoard();
  b.ideen = [{ id: 1, page_id: 7, status: 'offen' }];
  b._publishCounts();
  assert.deepEqual(badges.ideenCounts, { 7: 1 });
  // Buchwechsel: Board geleert, der neue Bestand noch unterwegs, eine alte Antwort kommt an.
  nav.selectedBookId = '4';
  b.resetBoard();
  badges.ideenCounts = { 99: 3 }; badges.chapterIdeenCounts = { 5: 2 };
  b._publishCounts();
  assert.deepEqual([badges.ideenCounts, badges.chapterIdeenCounts], [{ 99: 3 }, { 5: 2 }]);
});

const { crudMethods: motivCrudMethods } = await import('../../public/js/book/motiv/crud.js');
const { rechercheStatusMethods } = await import('../../public/js/book/recherche/status.js');
const { registerWorldFactsCard } = await import('../../public/js/cards/world-facts-card.js');

test('Motiv angelegt, Wechsel während des Nachladens: nichts im neuen Buch auswählen', async () => {
  const picked = [];
  const c = {
    ...motivCrudMethods, newMotifName: 'Meer', newThemeName: 'Zeit', _bookId: () => 3, busy: false, errorMessage: '',
    _pushUndo() {}, loadBoard: async () => switchBook(), _revealCreated: (n) => picked.push(n),
    selectMotif: async (id) => picked.push(id), selectTheme: async (id) => picked.push(id),
    _focusMotifName() {}, _focusThemeNameInput() {}, selectedTheme: () => ({ id: 1 }), newThemeMotifName: 'Wal',
  };
  for (const m of ['addMotif', 'addTheme', 'addMotifToTheme', 'createMotifAt', 'createThemeQuick']) {
    nav.selectedBookId = '3';
    await c[m]();
    assert.deepEqual(picked, [], m);
  }
});

test('Fehler nach dem Buchwechsel meldet sich nicht in der Karte des neuen Buchs', async () => {
  onFetch = () => { switchBook(); throw new Error('weg'); };
  const motiv = { ...motivCrudMethods, errorMessage: '', motivView: 'outline' };
  await motiv.setThemeColor({ id: 1, farbe: null }, motiv.themeColorKeys()[0]);
  assert.equal(motiv.errorMessage, '');
  nav.selectedBookId = '3';
  const r = { ...rechercheStatusMethods, items: [{ id: 1, status: 'offen' }], errorMessage: '', _replaceItem() {}, itemStatus: (i) => i.status, _patchItem: () => fetch('/x') };
  await r.setItemStatus(r.items[0], 'verworfen');
  assert.equal(urls.length, 2);
  assert.equal(r.errorMessage, '');
});

test('Umsortieren, Anhang, Werkstatt-Figur: Fehler nach dem Buchwechsel lässt das neue Buch in Ruhe', async () => {
  onFetch = () => { switchBook(); throw new Error('weg'); };
  const { dndMethods: motivDndMethods } = await import('../../public/js/book/motiv/dnd.js');
  const themes = [{ id: 1, position: 0 }, { id: 2, position: 1 }];
  const node = (id) => ({ dataset: { themeId: String(id) }, matches: () => true });
  const to = { children: [node(2), node(1)], insertBefore() {}, removeChild() {} };
  const motiv = { ...motivDndMethods, themes, errorMessage: '', loads: 0, $store: stores, _themeOrder: () => [1, 2], async loadBoard() { this.loads++; } };
  const run = motiv.onThemeSortEnd({ oldIndex: 0, newIndex: 1, to, from: to, item: to.children[0] });
  const neu = [{ id: 99 }];
  motiv.themes = neu;
  await run;
  assert.equal(motiv.themes, neu);
  assert.equal(motiv.errorMessage, '');
  assert.equal(motiv.loads, 0);

  const { rechercheMediaMethods } = await import('../../public/js/book/recherche/media.js');
  for (const go of [(r) => r.uploadImage({ id: 1 }, new Blob(['x'], { type: 'image/png' })), (r) => r.removeImage({ id: 1 }), (r) => r.removeDoc({ id: 1 }),
    (r) => r.uploadDoc({ id: 1 }, Object.assign(new Blob(['%PDF-'], { type: 'application/pdf' }), { name: 'a.pdf' }))]) {
    nav.selectedBookId = '3';
    const r = { ...rechercheMediaMethods, errorMessage: '', _replaceItem() {} };
    urls = [];
    await go(r);
    assert.equal(urls.length, 1);
    assert.equal(r.errorMessage, '');
  }

  const { crudMethods } = await import('../../public/js/figur-werkstatt/crud.js');
  for (const go of [(w) => w._doDelete(1), (w) => w._saveDraftNow()]) {
    nav.selectedBookId = '3';
    const w = { ...crudMethods, errorMessage: '', editName: 'A', drafts: [{ id: 1 }], selectedDraftId: 1, selectedDraft: () => ({ id: 1 }), _exportMindmap: () => null };
    urls = [];
    await go(w);
    assert.equal(urls.length, 1);
    assert.equal(w.errorMessage, '');
  }
});

test('Fakt gelöscht, während sein Formular offen ist: das Formular schliesst', async () => {
  registerWorldFactsCard();
  const c = cards.weltfaktenCard?.() || cards.worldFactsCard();
  c.loadWorldFacts = async () => {};
  c.wfEdit = { mode: 'edit', id: 5, draft: { fakt: 'getippt' } };
  await c.wfDelete({ id: 6 });
  assert.equal(c.wfEdit.id, 5);
  await c.wfDelete({ id: 5 });
  assert.notEqual(c.wfEdit.id, 5);
});
