// Bucheditor-Inhaltsverzeichnis (cards/book-editor/outline.js): Knoten aus dem
// Block-Modell (Tiefe, Ein-Abschnitt-Kapitel) und Sprung per Klick.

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

const { bookEditorOutlineMethods, buildOutlineNodes } = await import('../../public/js/cards/book-editor/outline.js');
const { buildBlocksFromPages } = await import('../../public/js/cards/book-editor/blocks.js');

test('scrollToBlock: wiederholte Sprünge sammeln keine Window-Listener an', () => {
  const ctx = {
    ...bookEditorOutlineMethods,
    visiblePageId: null,
    outlinePinnedPageId: null,
    $root: { querySelector: () => ({ closest: () => null, scrollIntoView() {} }) },
  };
  ctx.scrollToBlock(1);
  const afterOne = live.size;
  assert.ok(afterOne > 0);
  for (let i = 2; i <= 10; i++) ctx.scrollToBlock(i);
  assert.equal(live.size, afterOne, 'ein Sprung ersetzt die Listener des vorigen');
  assert.equal(ctx.outlinePinnedPageId, 10);
});

test('buildOutlineNodes: Ein-Abschnitt-Kapitel ist single, Mehr-Abschnitt-Kapitel nicht', () => {
  const nodes = buildOutlineNodes(buildBlocksFromPages([
    { pageId: 1, pageName: 'A', chapterId: 10, chapterName: 'K1', html: '' },
    { pageId: 2, pageName: 'B', chapterId: 20, chapterName: 'K2', html: '' },
    { pageId: 3, pageName: 'C', chapterId: 20, chapterName: 'K2', html: '' },
  ]));
  assert.deepEqual(nodes.map(n => [n.chapterId, n.single]), [[10, true], [20, false]]);
});

test('buildBlocksFromPages + Outline: Teil ohne eigenen Abschnitt bekommt Header, Unterkapitel echte Tiefe', () => {
  const chapters = [
    { id: 1, name: 'Teil I', parentId: null },
    { id: 2, name: 'Kapitel 1', parentId: 1 },
    { id: 3, name: 'Kapitel 2', parentId: 1 },
  ];
  const blocks = buildBlocksFromPages([
    { pageId: 1, pageName: 'A', chapterId: 2, chapterName: 'Kapitel 1', html: '' },
    { pageId: 2, pageName: 'B', chapterId: 3, chapterName: 'Kapitel 2', html: '' },
  ], chapters);
  assert.deepEqual(blocks.map(b => [b.kind, b.name, b.depth]), [
    ['chapter', 'Teil I', 0], ['chapter', 'Kapitel 1', 1], ['page', 'A', undefined],
    ['chapter', 'Kapitel 2', 1], ['page', 'B', undefined],
  ]);
  const nodes = buildOutlineNodes(blocks);
  assert.deepEqual(nodes.map(n => [n.name, n.depth, n.ancestors, n.count, n.single]), [
    ['Teil I', 0, [], 2, false],
    ['Kapitel 1', 1, [1], 1, true],
    ['Kapitel 2', 1, [1], 1, true],
  ]);
});

test('Nachführen: Zeile unter einem eingeklappten Kapitel (ohne Box) scrollt das Verzeichnis nicht', () => {
  const outline = {
    scrollTop: 200,
    getBoundingClientRect: () => ({ top: 50, bottom: 400 }),
    querySelector: () => ({
      getClientRects: () => [],
      getBoundingClientRect: () => ({ top: 0, bottom: 0 }),
    }),
  };
  bookEditorOutlineMethods._scrollOutlineToPage.call({ $root: { querySelector: () => outline } }, 7);
  assert.equal(outline.scrollTop, 200);
});
