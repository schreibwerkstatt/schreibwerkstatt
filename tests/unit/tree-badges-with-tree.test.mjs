// Buchwechsel: Baum und Plaketten erscheinen zusammen (book/tree/load.js).
// Kaemen die Plaketten erst nach dem gezeichneten Baum, naehmen sie den Namen
// Platz weg, und lange Titel spraengen sichtbar auf eine Zeile mehr.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentRepo } from '../../public/js/repo/content.js';
import { makeLoadCtx, serverTree } from './_helpers/tree-load-ctx.mjs';

const later = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// Laedt mit verzoegerten Plaketten-Antworten und merkt sich den Umfang, den das
// erste Bild nach dem Baum-Aufbau zeigte (Makrotask nach `build`).
async function load({ source, badgeMs }) {
  const ctx = makeLoadCtx({ treeBookId: source === 'bookSwitch' ? '9' : '3' });
  const build = ctx._buildTreeFromResponse;
  let firstPaint = null;
  ctx._buildTreeFromResponse = function (...args) {
    const r = build.apply(this, args);
    firstPaint = new Promise((resolve) => { setImmediate(() => resolve({ ...this.tokEsts })); });
    return r;
  };
  const prevTree = contentRepo.bookTree;
  const prevFetch = globalThis.fetch;
  contentRepo.bookTree = async () => serverTree([{ id: 1, updated_at: 't1' }]);
  globalThis.fetch = async (url) => {
    await later(badgeMs);
    const body = String(url).startsWith('/history/page-stats/')
      ? { 1: { updated_at: 't1', tok: 5, words: 3, chars: 20 } } : {};
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  try {
    await ctx.loadPages({ source });
    return { first: await firstPaint, end: ctx.tokEsts };
  } finally { contentRepo.bookTree = prevTree; globalThis.fetch = prevFetch; }
}

const FILLED = { 1: { tok: 5, words: 3, chars: 20 } };

test('Buchwechsel: das erste Bild des Baums traegt die Plaketten schon', async () => {
  const { first } = await load({ source: 'bookSwitch', badgeMs: 40 });
  assert.deepEqual(first, FILLED);
});

test('Langsame Plaketten halten den Baum nicht auf, kommen aber nach', async () => {
  const { first, end } = await load({ source: 'bookSwitch', badgeMs: 700 });
  assert.deepEqual(first, {}, 'Baum steht vor den Plaketten');
  assert.deepEqual(end, FILLED);
});
