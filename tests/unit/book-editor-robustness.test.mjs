// Bucheditor: Robustheit rund um Sichern, Neuladen und gelöschte Abschnitte.
//   - Buch-/Ansichtswechsel wartet nicht auf Offline-Blöcke (Entwurf liegt,
//     die Outbox sendet nach) — sonst hinge der Wechsel bis zu den Timeouts.
//   - Neuladen meldet, was ungespeichert blieb, und bricht ab, wenn ein Block
//     weder gespeichert noch lokal gesichert ist.
//   - Laden eines anderen Buchs räumt den Session-State des alten, auch wenn
//     es einen laufenden Wechsel überholt.
//   - Die Save-Queue speichert einen Block nie zweimal gleichzeitig.
//   - Ein «anderswo gelöschter» Abschnitt ist nicht mehr bearbeitbar.
//   - Suchtreffer folgen Änderungen von aussen.
//   - Die Server-Probe nach einem Offline-Laden lädt das Buch nur einmal.

import test from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
const statusCalls = [];
globalThis.window = globalThis.window || {};
Object.assign(globalThis.window, {
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {},
  Alpine: { data: (_name, f) => { factory = f; }, store: () => ({ selectedBookId: 7 }) },
  __app: {
    showBookEditorCard: false,
    t: (k, p) => (p ? `${k}:${JSON.stringify(p)}` : k),
    tn: (k, n, p) => `${k}:${n}${p ? ':' + JSON.stringify(p) : ''}`,
    setStatus: (...a) => statusCalls.push(a),
  },
});
globalThis.Alpine = { store: () => ({ selectedBookId: 7 }) };
globalThis.document = globalThis.document || {
  createElement: () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null }),
};

const { registerBookEditorCard } = await import('../../public/js/cards/book-editor-card.js');
const { createAutosaveTimers } = await import('../../public/js/editor/shared/autosave.js');
const { createTimerBag } = await import('../../public/js/editor/shared/timers.js');
const { fetchContentsOnce } = await import('../../public/js/cards/book-editor/blocks.js');
registerBookEditorCard();

function makeCard() {
  const card = factory();
  card._autosave = createAutosaveTimers(() => {});
  card._savedFlash = createTimerBag();
  card._clearCommentHL = () => {};
  card._scheduleCommentRecompute = () => {};
  card._loadBookComments = () => {};
  card._loadHeads = () => {};
  card.$nextTick = () => {};
  card.$root = { querySelector: () => null, querySelectorAll: () => [] };
  return card;
}

const page = (id, extra = {}) => ({
  kind: 'page', pageId: id, name: 'P' + id, html: '<p>x</p>', originalHtml: '<p>x</p>',
  dirty: false, saving: false, saveError: '', conflict: null, savedAt: null, offline: false,
  deleted: false, draftFailed: false, _rev: 0, ...extra,
});

const okFetch = (calls) => async () => {
  calls.push('fetch');
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ bookId: 7, chapters: [], pages: [] }) };
};

async function withFetch(fn, impl) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = orig; }
}

test('_resetSession: Offline-Block wird nicht erneut gespeichert, gilt als lokal gesichert', async () => {
  statusCalls.length = 0;
  const card = makeCard();
  card.blocks = [page(1, { dirty: true, offline: true }), page(2, { dirty: true })];
  const saved = [];
  card._saveBlock = async (blk) => { saved.push(blk.pageId); blk.dirty = false; };
  await card._resetSession({ reload: false });
  assert.deepEqual(saved, [2], 'nur der Block ohne Netzfehler läuft noch einmal');
  assert.equal(statusCalls.length, 1);
  assert.match(statusCalls[0][0], /bookEditor\.keptAsDraft/);
});

test('_load (gleiches Buch): Block weder gespeichert noch lokal gesichert → Neuladen bricht ab', async () => {
  statusCalls.length = 0;
  const card = makeCard();
  card._loadedBookId = 7;
  const a = page(1, { dirty: true, draftFailed: true });
  card.blocks = [a];
  card._saveBlock = async (blk) => { blk.saveError = 'x'; };
  const calls = [];
  await withFetch(() => card._load(7), okFetch(calls));
  assert.deepEqual(calls, [], 'kein Neuaufbau über ungesichertem Text');
  assert.equal(card.blocks[0], a);
  assert.equal(statusCalls.length, 1);
  assert.match(statusCalls[0][0], /bookEditor\.reloadBlocked/);
  assert.equal(statusCalls[0][1], true);
  card._autosave.clearAll();
});

test('_load (gleiches Buch): ungespeichert, aber als Entwurf gesichert → Hinweis, dann neu laden', async () => {
  statusCalls.length = 0;
  const card = makeCard();
  card._loadedBookId = 7;
  card.blocks = [page(1, { dirty: true, conflict: { remoteUpdatedAt: 'x' } })];
  card._saveBlock = async () => {};
  const calls = [];
  await withFetch(() => card._load(7), okFetch(calls));
  assert.deepEqual(calls, ['fetch']);
  assert.ok(statusCalls.some(c => /bookEditor\.keptAsDraft/.test(c[0])), 'Meldung wie beim Buchwechsel');
  card._autosave.clearAll();
});

test('_load eines anderen Buchs räumt Session-State des alten (überholter Wechsel)', async () => {
  const card = makeCard();
  card._loadedBookId = 3;
  card.blocks = [];
  card.conflictResolution = { pageId: 1, merged: [], conflicts: [], decisions: {} };
  card.commentSelectedRootId = 5;
  card.outlinePinnedPageId = 1;
  card.collapsedChapters = { 10: true };
  card.structureStale = true;
  const calls = [];
  await withFetch(() => card._load(7), okFetch(calls));
  assert.equal(card.conflictResolution, null);
  assert.equal(card.commentSelectedRootId, null);
  assert.equal(card.outlinePinnedPageId, null);
  assert.deepEqual(card.collapsedChapters, {});
  assert.equal(card.structureStale, false);
  assert.equal(card._loadedBookId, 7);
});

test('_load: vorbelegte Antwort (Server-Probe) wird nicht ein zweites Mal geholt', async () => {
  const card = makeCard();
  const calls = [];
  await withFetch(() => card._load(7, { data: { bookId: 7, chapters: [], pages: [] } }), okFetch(calls));
  assert.deepEqual(calls, []);
  assert.equal(card.loading, false);
  assert.equal(card._loadedBookId, 7);
});

test('_reloadIfServerBack: ein einziger Abruf des Buchs', async () => {
  const card = makeCard();
  card.offlineSource = true;
  card.blocks = [page(1)];
  const calls = [];
  await withFetch(() => card._reloadIfServerBack(7), okFetch(calls));
  assert.deepEqual(calls, ['fetch']);
  assert.equal(card.offlineSource, false, 'frisch geladen');
});

test('Save-Queue: ein schon speichernder Block wird nicht parallel ein zweites Mal gespeichert', async () => {
  const card = makeCard();
  const a = page(1, { dirty: true, saving: true });
  card.blocks = [a];
  const saved = [];
  card._saveBlock = async (blk) => { saved.push(blk.pageId); };
  card.saveQueue = [1];
  await card._processQueue();
  assert.deepEqual(saved, []);
  assert.equal(a._saveAgain, true, 'nach dem laufenden Save direkt noch einmal');
});

test('Gelöschter Abschnitt: nicht aktivierbar, Pfeiltasten springen darüber', async () => {
  const card = makeCard();
  const a = page(1);
  const gone = page(2, { dirty: true, deleted: true });
  const c = page(3);
  card.blocks = [a, gone, c];
  await card.activateBlock(gone);
  assert.equal(card.activePageId, null);
  assert.equal(card._neighborBlock(a, 1), c);
  assert.equal(card._neighborBlock(c, -1), a);
});

test('Aktiver Abschnitt wird anderswo gelöscht → er wird verlassen', () => {
  const card = makeCard();
  const a = page(1, { dirty: true });
  card.blocks = [a];
  card.activePageId = 1;
  card._onPageGone(1);
  assert.equal(a.deleted, true);
  assert.equal(card.activePageId, null);
  card._autosave.clearAll();
});

test('Ersetzen überspringt Treffer in gelöschten Abschnitten', () => {
  const card = makeCard();
  card.blocks = [page(1), page(2, { dirty: true, deleted: true })];
  card._matchStillValid = () => true;
  const done = [];
  card._doReplaceAt = (m) => { done.push(m.pageId); return null; };
  card._commitReplaced = () => {};
  const r = card._replaceMatches([{ pageId: 1 }, { pageId: 2 }], () => 'neu');
  assert.deepEqual(done, [1]);
  assert.equal(r.skipped, 1);
});

test('Abschnitt fällt aus dem Stream → offene Suche rechnet ohne Sprung neu, Position bleibt', async () => {
  const card = makeCard();
  const a = page(1);
  const b = page(2);
  const c = page(3);
  card.blocks = [a, b, c];
  card.findOpen = true;
  card.findTerm = 'x';
  card.findMatches = [{ pageId: 1 }, { pageId: 2 }, { pageId: 3 }, { pageId: 3 }];
  card.findIndex = 3;   // zweiter Treffer in Abschnitt 3
  let selected = 0;
  card._selectMatch = () => { selected++; };
  card.recomputeFindMatches = function () {
    this.findMatches = this.blocks.filter(x => x.kind === 'page').flatMap(x => x.pageId === 3 ? [{ pageId: 3 }, { pageId: 3 }] : [{ pageId: x.pageId }]);
    this.findIndex = 0;
  };
  card._removeBlock(b);
  assert.ok(card.findMatches.every(m => m.pageId !== 2), 'Treffer des entfernten Abschnitts sofort weg');
  await new Promise(r => setTimeout(r, 250));
  assert.equal(card.findMatches.length, 3);
  assert.equal(card.findIndex, 2, 'weiter beim zweiten Treffer in Abschnitt 3');
  assert.equal(selected, 0, 'kein Scrollen wegen einer Änderung von aussen');
});

test('Such-Schalter (Aa/W/Namensformen) behält die Stelle statt auf den ersten Treffer zu springen', () => {
  const card = makeCard();
  card.blocks = [page(1), page(2), page(3)];
  card.findOpen = true;
  card.findTerm = 'x';
  card.findMatches = [{ pageId: 1 }, { pageId: 2 }, { pageId: 3 }, { pageId: 3 }];
  card.findIndex = 3;   // zweiter Treffer in Abschnitt 3
  card.recomputeFindMatches = function () {
    // Mit dem neuen Schalter fällt der Treffer in Abschnitt 2 weg.
    this.findMatches = [{ pageId: 1 }, { pageId: 3 }, { pageId: 3 }];
    this.findIndex = 0;
  };
  card.toggleFindOption('findCaseSensitive');
  assert.equal(card.findCaseSensitive, true);
  assert.equal(card.findIndex, 2, 'weiter beim zweiten Treffer in Abschnitt 3');
});

test('Einzel-Ersetzen sucht nur im betroffenen Abschnitt neu, nicht im ganzen Buch', () => {
  const card = makeCard();
  card.blocks = [page(1), page(2)];
  card.findOpen = true;
  card.findTerm = 'x';
  const m1 = { pageId: 1, startNode: {}, endNode: {} };
  const m2 = { pageId: 2, startNode: {}, endNode: {} };
  card.findMatches = [m1, m2];
  card.findIndex = 0;
  card.$nextTick = (fn) => fn();
  card._canEdit = () => true;
  card._matchStillValid = () => true;
  card._historyBeforeReplace = () => {};
  card._doReplaceAt = () => null;
  card._selectMatch = (i) => { card.findIndex = i; };
  let full = 0;
  card.recomputeFindMatches = () => { full++; };
  const rescanned = [];
  card._rescanFindPage = (id) => { rescanned.push(id); card.findMatches = [m2]; };
  card.replaceCurrent();
  assert.equal(full, 0, 'kein Volldurchlauf');
  assert.deepEqual(rescanned, [1]);
  assert.equal(card.findMatches[card.findIndex], m2, 'weiter beim nächsten Treffer');
});

test('fetchContentsOnce: hängender Server endet nach dem Timeout als Netzfehler', async () => {
  const hang = (_url, opts) => new Promise((_resolve, reject) => {
    opts?.signal?.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  await withFetch(async () => {
    await assert.rejects(fetchContentsOnce(7, { timeoutMs: 20 }), (e) => e.status === 0);
  }, hang);
});
