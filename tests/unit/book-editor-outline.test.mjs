// Bucheditor-Inhaltsverzeichnis (cards/book-editor/outline.js): Sprung per Klick.

import test from 'node:test';
import assert from 'node:assert/strict';

// Window-Listener zählen: angemeldet minus abgemeldet (auch per Signal).
const live = new Map();
globalThis.window = {
  addEventListener(type, fn, opts) {
    const key = { type, fn };
    live.set(key, true);
    const drop = () => live.delete(key);
    if (opts?.signal) opts.signal.addEventListener('abort', drop, { once: true });
    if (opts?.once) key.once = drop;
  },
  removeEventListener() {},
};

const { bookEditorOutlineMethods } = await import('../../public/js/cards/book-editor/outline.js');

test('scrollToBlock: wiederholte Sprünge sammeln keine Window-Listener an', () => {
  const ctx = {
    ...bookEditorOutlineMethods,
    visiblePageId: null,
    outlinePinnedPageId: null,
    $root: { querySelector: () => ({ scrollIntoView() {} }) },
  };
  ctx.scrollToBlock(1);
  const afterOne = live.size;
  assert.ok(afterOne > 0);
  for (let i = 2; i <= 10; i++) ctx.scrollToBlock(i);
  assert.equal(live.size, afterOne, 'ein Sprung ersetzt die Listener des vorigen');
  assert.equal(ctx.outlinePinnedPageId, 10);
});
