// Plaketten des Seitenbaums bei einem gescheiterten Teil-Read (book/tree/build.js#
// _applySidebarBadges): derselbe Buchstand bleibt stehen, nach einem Buchwechsel
// darf nichts vom alten Buch uebrig sein.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentRepo } from '../../public/js/repo/content.js';
import { treeEditStatusMethods } from '../../public/js/book/tree/edit-status.js';
import { makeLoadCtx, serverTree } from './_helpers/tree-load-ctx.mjs';

const KEYS = ['ideenCounts', 'chapterIdeenCounts', 'rechercheCounts', 'chapterRechercheCounts',
  'shareCommentCounts', 'shareLinkCounts', 'plotBeatCounts', 'chapterPlotBeatCounts', 'ablage'];

function ctxWithBadges(treeBookId) {
  const ctx = makeLoadCtx({ treeBookId, pages: [{ id: 1, updated_at: 't1' }] });
  ctx._applyPageStatus = treeEditStatusMethods._applyPageStatus;
  for (const k of KEYS) ctx.$store.badges[k] = { 1: 4 };
  ctx.$store.badges.editStatus = { 1: { status: 'final' } };
  ctx.$store.badges.editStatusChain = ['entwurf', 'final'];
  ctx.currentPage = { id: 1, book_id: '9' };
  return ctx;
}

async function load(ctx, source, failing) {
  const prevTree = contentRepo.bookTree;
  const prevFetch = globalThis.fetch;
  contentRepo.bookTree = async () => serverTree([{ id: 1, updated_at: 't1' }]);
  globalThis.fetch = async (url) => {
    if (failing(String(url))) throw new TypeError('offline');
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ 1: 7 }), text: async () => '{"1":7}' };
  };
  try { await ctx.loadPages({ source }); } finally { contentRepo.bookTree = prevTree; globalThis.fetch = prevFetch; }
}

test('Reload desselben Buchs: gescheiterte Reads lassen Plaketten und Bearbeitungsstand stehen', async () => {
  const ctx = ctxWithBadges('3');
  await load(ctx, 'job', () => true);
  for (const k of KEYS) assert.deepEqual(ctx.$store.badges[k], { 1: 4 }, k);
  assert.deepEqual(ctx.$store.badges.editStatus, { 1: { status: 'final' } });
  assert.deepEqual(ctx.$store.badges.editStatusChain, ['entwurf', 'final']);
  assert.equal(ctx.currentPageRechercheCount, 4, 'Editor-Plakette folgt dem behaltenen Stand');
});

test('Ein einzelner Fehlschlag haelt nur seine Plakette fest, die uebrigen werden frisch', async () => {
  const ctx = ctxWithBadges('3');
  await load(ctx, 'job', (u) => u.startsWith('/ideen/counts') && !u.includes('kind=chapter'));
  assert.deepEqual(ctx.$store.badges.ideenCounts, { 1: 4 });
  assert.deepEqual(ctx.$store.badges.chapterIdeenCounts, { 1: 7 });
  assert.deepEqual(ctx.$store.badges.plotBeatCounts, { 1: 7 });
});

test('Buchwechsel mit gescheiterten Reads: keine Werte des alten Buchs', async () => {
  const ctx = ctxWithBadges('9');
  await load(ctx, 'bookSwitch', () => true);
  for (const k of KEYS) assert.deepEqual(ctx.$store.badges[k], {}, k);
  assert.deepEqual(ctx.$store.badges.editStatus, {});
  assert.deepEqual(ctx.$store.badges.editStatusChain, []);
});
