// Bucheditor: Kapitelwahl und Lesefortschritt (cards/book-editor/review.js).

import test from 'node:test';
import assert from 'node:assert/strict';

const badges = { editStatus: {}, editStatusChain: ['rohfassung', 'ueberarbeitet', 'redigiert', 'final'] };
const session = { currentUser: { email: 'a@b' } };
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.Alpine = { store: (n) => ({ badges, session })[n] };
globalThis.window = { Alpine: globalThis.Alpine, addEventListener() {} };

const { scopeMembers, scopeOfPage, defaultReviewGoal, isReviewed, bookEditorReviewMethods, reviewState, SCOPE_SOLO } =
  await import('../../public/js/cards/book-editor/review.js');
const { buildOutlineNodes } = await import('../../public/js/cards/book-editor/outline.js');
const { bookEditorFindMethods } = await import('../../public/js/cards/book-editor/find.js');

const ch = (id, depth = 0) => ({ kind: 'chapter', chapterId: id, name: 'K' + id, depth });
const pg = (id, extra = {}) => ({ kind: 'page', pageId: id, name: 'P' + id, dirty: false, saving: false, conflict: null, deleted: false, originalUpdatedAt: '2026-01-01T00:00:00Z', ...extra });
const book = () => [pg(1), ch(10), pg(2), ch(11, 1), pg(3), ch(20), pg(4), pg(5)];
const entry = (status, extra = {}) => ({ status, stale: false, content_updated_at: '2026-01-01T00:00:00Z', ...extra });

function ctx(blocks = book()) {
  const log = [];
  const c = {
    ...bookEditorReviewMethods, ...reviewState(), blocks, log,
    collapsedChapters: {}, activePageId: null, _loadedBookId: 7, _queueRun: null,
    get outlineNodes() { return buildOutlineNodes(this.blocks); },
    _memo: (k, d, fn) => fn(),
    _canEdit: () => true, _deactivateBlock() { this.activePageId = null; },
    _scheduleCommentRecompute() {}, $nextTick() {},
    scrollToBlock: (id) => log.push('scroll ' + id),
    _enqueueSave(id) {
      log.push('save ' + id);
      const b = this.blocks.find((x) => x.pageId === id);
      this._queueRun = Promise.resolve().then(() => { if (!b.stuck) { b.dirty = false; b.originalUpdatedAt = '2026-02-02T00:00:00Z'; } });
    },
  };
  globalThis.window.__app = {
    t: (k) => k, setStatus: (m) => log.push('msg ' + m), editStatusLabel: (s) => s,
    pageEditStatus: (id) => badges.editStatus[id] || null,
    async setPageEditStatus(id, status) {
      log.push(`set ${id} ${status}`);
      badges.editStatus = { ...badges.editStatus, [id]: entry(status, { content_updated_at: blocks.find((b) => b.pageId === id).originalUpdatedAt }) };
    },
  };
  badges.editStatus = {};
  return c;
}

test('Kapitelwahl umfasst Unterkapitel; Vorspann und verschwundenes Kapitel', () => {
  const nodes = buildOutlineNodes(book());
  assert.deepEqual([...scopeMembers(nodes, '10').pages], [2, 3]);
  assert.deepEqual([...scopeMembers(nodes, '11').pages], [3]);
  assert.deepEqual([...scopeMembers(nodes, SCOPE_SOLO).pages], [1]);
  assert.equal(scopeMembers(nodes, ''), null);
  assert.equal(scopeMembers(nodes, '999'), null, 'unbekanntes Kapitel = ganzes Buch, nie ein leerer Stream');
  assert.equal(scopeOfPage(nodes, 3), '10');
  assert.equal(scopeOfPage(nodes, 1), SCOPE_SOLO);
});

test('Abschnitt mit Konflikt bleibt trotz Kapitelwahl sichtbar', () => {
  const c = ctx();
  c.scopeChapterId = '10';
  assert.equal(c.rowShown(c.blocks[6]), false);
  c.blocks[6].conflict = {};
  assert.equal(c.rowShown(c.blocks[6]), true);
});

test('Gelesen: ab Zielstufe, nicht nach einer späteren Änderung', () => {
  assert.equal(defaultReviewGoal(badges.editStatusChain), 'redigiert');
  assert.equal(defaultReviewGoal(['roh', 'gegengelesen', 'schlussredigiert', 'freigegeben']), 'gegengelesen');
  assert.equal(isReviewed(entry('final'), pg(1), 'redigiert'), true);
  assert.equal(isReviewed(entry('ueberarbeitet'), pg(1), 'redigiert'), false);
  assert.equal(isReviewed(entry('redigiert', { stale: true }), pg(1), 'redigiert'), false);
  assert.equal(isReviewed(entry('redigiert'), pg(1, { originalUpdatedAt: '2026-01-03T00:00:00Z' }), 'redigiert'), false);
  assert.equal(isReviewed(null, pg(1), 'redigiert'), false);
});

test('markReviewed: erst speichern, dann Stufe, dann nächster offener im Kapitel', async () => {
  const c = ctx();
  c.scopeChapterId = '20';
  c.blocks[6].dirty = true;
  await c.markReviewed(c.blocks[6]);
  assert.deepEqual(c.log, ['save 4', 'set 4 redigiert', 'scroll 5']);
  assert.deepEqual(c.reviewProgress(), { done: 1, total: 2 });
  await c.markReviewed(c.blocks[7]);
  assert.equal(c.log.at(-1), 'msg bookEditor.review.allDone', 'nicht ins nächste Kapitel springen');
});

test('markReviewed: nicht gespeichert → keine Stufe', async () => {
  const c = ctx();
  Object.assign(c.blocks[6], { dirty: true, stuck: true });
  await c.markReviewed(c.blocks[6]);
  assert.deepEqual(c.log, ['save 4', 'msg bookEditor.review.notSaved']);
  assert.equal(c.reviewBusyId, null);
});

test('markReviewed stuft ein seither bearbeitetes «final» nicht zurück', async () => {
  const c = ctx();
  badges.editStatus = { 4: entry('final', { stale: true }) };
  await c.markReviewed(c.blocks[6]);
  assert.equal(c.log[0], 'set 4 final');
});

test('Wahl je Buch gemerkt; gelöschtes Kapitel fällt auf das ganze Buch zurück', () => {
  const c = ctx();
  c.chooseScope('20');
  c._revealInScope(2); // Sprung aus der Suche: wechselt, zählt aber nicht als Wahl
  assert.equal(c.scopeChapterId, '10');
  c.setReviewGoal('final');
  const d = ctx();
  d._restoreReviewPrefs(true);
  assert.deepEqual([d.scopeChapterId, d.currentReviewGoal()], ['20', 'final']);
  const gone = ctx([ch(10), pg(2)]);
  gone._restoreReviewPrefs(true);
  assert.equal(gone.scopeChapterId, '');
});

test('Suche: Treffer ausserhalb wird erst gezeigt, nie ungesehen ersetzt oder übersprungen', () => {
  const c = Object.assign(ctx(), bookEditorFindMethods, {
    findMatches: [{ pageId: 4, startNode: {}, endNode: {} }, { pageId: 5, startNode: {}, endNode: {} }], findIndex: 0,
    _refreshFindHighlights() {}, closeReplacePreview() {}, _blockById: () => ({}),
    _doReplaceAt() { throw new Error('ungesehen ersetzt'); },
  });
  c.scopeChapterId = '10';
  c._selectMatch(0, { reveal: false });
  assert.equal(c.scopeChapterId, '10', 'Tippen wechselt das Kapitel nicht');
  c.replaceCurrent();
  assert.deepEqual([c.scopeChapterId, c.findIndex], ['20', 0]);
  c.scopeChapterId = '10';
  c.findNext();
  assert.deepEqual([c.scopeChapterId, c.findIndex], ['20', 0]);
});

test('Neue Runde: alles wieder offen, Stufen bleiben, erneut Markieren zählt', async () => {
  const c = ctx();
  c.blocks.length = 0;
  c.blocks.push(ch(20), pg(4), pg(5));
  const at = (t) => `2026-03-0${t}T00:00:00.000Z`;
  badges.editStatus = { 4: entry('final', { updated_at: at(1) }), 5: entry('redigiert', { updated_at: at(2) }) };
  assert.equal(c.reviewCanStartRound(), true);
  let offered = 0;
  window.__app.offerSnapshot = async () => { offered++; };
  await c.startReviewRound();
  assert.deepEqual([c.reviewProgress(), offered], [{ done: 0, total: 2 }, 1]);
  assert.equal(c.reviewMarkStatus(c.blocks[1]), 'final', 'der Knopf nennt die Stufe, die er setzt');
  const set = window.__app.setPageEditStatus;
  window.__app.setPageEditStatus = async (id, st) => { await set(id, st); badges.editStatus[id].updated_at = at(3); };
  await c.markReviewed(c.blocks[1]);
  assert.equal(c.log.includes('set 4 final'), true);
  assert.deepEqual(c.reviewProgress(), { done: 1, total: 2 });

  const d = ctx([ch(20), pg(4), pg(5)]);
  badges.editStatus = { 4: entry('final', { updated_at: at(1) }) };
  d._restoreReviewPrefs(true);
  assert.equal(d.reviewProgress().done, 0, 'Runde übersteht ein Neuladen');
  d.endReviewRound();
  assert.equal(d.reviewProgress().done, 1);
});

test('Neue Runde mit ungespeichertem Text: erst speichern, sonst keine Fassung anbieten', async () => {
  const c = ctx();
  badges.editStatus = { 4: entry('final', { updated_at: '2026-03-01T00:00:00.000Z' }) };
  let offered = 0;
  window.__app.offerSnapshot = async () => { offered++; };
  c.dirtyCount = 1;
  c.saveAllDirty = async () => { c.log.push('saveAll'); };
  await c.startReviewRound();
  assert.deepEqual([c.log, offered], [['saveAll'], 0]);
  c.saveAllDirty = async () => { c.dirtyCount = 0; };
  c.reviewRoundAt = '';
  await c.startReviewRound();
  assert.equal(offered, 1);
});
