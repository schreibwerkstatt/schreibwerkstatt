// Ein Reload desselben Buchs (Job fertig, Wake, Neuladen-Knopf) verwirft die
// Umfang-Schaetzwerte der Abschnitte, die sich seit dem alten Baum geaendert
// haben — auch wenn der Stats-Cache des Servers fuer KEINEN Abschnitt passt.
//
// WARUM: `_applySidebarBadges` (tree/build.js) ersetzt `tokEsts` nur, wenn
// mindestens ein Cache-Eintrag zum Baum passt; sonst bleibt der alte Stand
// stehen (das deckt den gescheiterten Fetch ab). Hatte ein Import alle
// Abschnitte serverseitig neu geschrieben, passte keiner — die alten Werte
// blieben, und weil nichts „fehlte", holte `loadTokenEstimates` auch nichts nach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentRepo } from '../../public/js/repo/content.js';
import { makeLoadCtx, serverTree, stubFetch } from './_helpers/tree-load-ctx.mjs';

async function reload({ before, after, tokEsts }) {
  const ctx = makeLoadCtx({ treeBookId: '3', pages: before, tokEsts });
  const prevTree = contentRepo.bookTree;
  contentRepo.bookTree = async () => serverTree(after);
  const restore = stubFetch({}); // Stats-Cache ohne passenden Eintrag
  try {
    await ctx.loadPages({ source: 'job' });
  } finally {
    contentRepo.bookTree = prevTree;
    restore();
  }
  return ctx;
}

test('Reload verwirft Schaetzwerte geaenderter Abschnitte, auch ohne Cache-Treffer', async () => {
  const ctx = await reload({
    before: [{ id: 1, chapter_id: 10, updated_at: 't1' }, { id: 2, chapter_id: 10, updated_at: 't1' }],
    after: [{ id: 1, updated_at: 't2' }, { id: 2, updated_at: 't1' }],
    tokEsts: { 1: { tok: 10, words: 5, chars: 40 }, 2: { tok: 20, words: 8, chars: 80 } },
  });
  assert.equal(ctx.tokEsts[1], undefined, 'Abschnitt 1 wurde serverseitig geaendert — alter Umfang muss weg.');
  assert.deepEqual(ctx.tokEsts[2], { tok: 20, words: 8, chars: 80 }, 'Unveraenderter Abschnitt behaelt seinen Wert.');
  assert.ok(ctx.calls.includes('tokenEstimates'), 'Fehlende Werte werden nachgeholt.');
});

test('Buchwechsel faengt ohnehin leer an', async () => {
  const ctx = makeLoadCtx({ treeBookId: '9', pages: [{ id: 1, updated_at: 't1' }], tokEsts: { 1: { tok: 1, words: 1, chars: 4 } } });
  const prevTree = contentRepo.bookTree;
  contentRepo.bookTree = async () => serverTree([{ id: 1, updated_at: 't1' }]);
  const restore = stubFetch({});
  try { await ctx.loadPages({ source: 'bookSwitch' }); } finally { contentRepo.bookTree = prevTree; restore(); }
  assert.deepEqual(ctx.tokEsts, {});
});
