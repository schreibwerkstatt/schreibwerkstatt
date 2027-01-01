// Fremde Saves (Mac-Client, zweites Geraet, anderer Tab desselben Browsers)
// muessen die Umfang-Schaetzwerte (`tokEsts`) der geaenderten Abschnitte
// nachziehen. Heute-Ring, Wochenbalken, Serie, Seitenbaum-Plaketten und Σ-Zeile
// rechnen den Live-Stand daraus — ohne Nachzug standen sie still, solange der
// volle Collab-Poll lief (der die Drift-Probe samt Nachzug abschaltet).

import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { appCollabMethods } from '../../public/js/app/app-collab.js';
import { treeTokenEstimateMethods, TOK_EST_REFRESH_DEBOUNCE_MS } from '../../public/js/book/tree/token-estimates.js';

mock.timers.enable({ apis: ['setTimeout'] });

function makeCollabCtx() {
  return {
    currentPage: null,
    refreshed: [],
    _pageIdOrderMap: new Map([[1, 0], [2, 1], [3, 2]]),
    $store: { collab: { recentRemoteEdits: new Map(), collabToast: null, _collabToastTimer: null } },
    t: (key) => key,
    _removePageFromTree() {},
    _scheduleTreeCatchUp() {},
    _refreshTokEstsFor(ids) { this.refreshed.push(...ids); },
    ...appCollabMethods,
  };
}

test('Collab-Aenderungen ziehen die Schaetzwerte der geaenderten Abschnitte nach (ohne geloeschte)', () => {
  const ctx = makeCollabCtx();
  ctx._applyCollabChanges([
    { page_id: 1, kind: 'update', is_self: true, device_label: 'MacBook' },
    { page_id: 2, kind: 'delete', is_self: true },
    { page_id: 3, is_self: false, last_editor_email: 'a@example.com' },
  ]);
  assert.deepEqual(ctx.refreshed.sort(), [1, 3]);
});

test('Auch die offene Seite wird nachgezogen', () => {
  const ctx = makeCollabCtx();
  ctx.currentPage = { id: 1, updated_at: '2026-01-01T00:00:00.000Z' };
  ctx._onCurrentPageRemoteEdit = () => {};
  ctx._applyCollabChanges([{ page_id: 1, kind: 'update', is_self: true }]);
  assert.deepEqual(ctx.refreshed, [1]);
});

function makeTreeCtx(fetchImpl) {
  const ctx = {
    _tokenEstGen: 3,
    tokEsts: { 1: { chars: 100 }, 2: { chars: 200 } },
    $store: { nav: { selectedBookId: 42, pages: [{ id: 1 }, { id: 2 }] } },
    ...treeTokenEstimateMethods,
  };
  globalThis.fetch = fetchImpl;
  return ctx;
}

const okResponse = (stats) => ({ ok: true, json: async () => ({ stats }) });
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('_refreshTokEstsFor buendelt dicht folgende Meldungen in einen Request und ersetzt tokEsts', async () => {
  const calls = [];
  const ctx = makeTreeCtx(async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return okResponse({ 1: { chars: 150 }, 2: { chars: 260 } });
  });
  const before = ctx.tokEsts;
  ctx._refreshTokEstsFor([1]);
  ctx._refreshTokEstsFor([2, 1]);
  // Bis zur Antwort bleiben die alten Werte stehen (kein Flackern auf den Snapshot).
  assert.equal(ctx.tokEsts[1].chars, 100);
  mock.timers.tick(TOK_EST_REFRESH_DEBOUNCE_MS);
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/sync/page-stats/42');
  assert.deepEqual(calls[0].body.ids.sort(), [1, 2]);
  assert.equal(ctx.tokEsts[1].chars, 150);
  assert.equal(ctx.tokEsts[2].chars, 260);
  // Reassign statt Index-Assign: Memos mit der tokEsts-Referenz als Quelle invalidieren.
  assert.notEqual(ctx.tokEsts, before);
});

test('_refreshTokEstsFor verwirft die Antwort nach Buchwechsel', async () => {
  const ctx = makeTreeCtx(async () => {
    ctx._tokenEstGen++;
    return okResponse({ 1: { chars: 999 } });
  });
  ctx._refreshTokEstsFor([1]);
  mock.timers.tick(TOK_EST_REFRESH_DEBOUNCE_MS);
  await flush();
  assert.equal(ctx.tokEsts[1].chars, 100);
});

test('_refreshTokEstsFor laesst bei Netzfehler den alten Stand stehen', async () => {
  const ctx = makeTreeCtx(async () => { throw new Error('offline'); });
  ctx._refreshTokEstsFor([1]);
  mock.timers.tick(TOK_EST_REFRESH_DEBOUNCE_MS);
  await flush();
  assert.equal(ctx.tokEsts[1].chars, 100);
});
