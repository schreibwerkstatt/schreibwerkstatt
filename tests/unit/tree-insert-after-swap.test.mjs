// Frisch angelegte Abschnitte/Kapitel landen im LEBENDEN Baum, auch wenn er
// waehrend des Anlegens ausgetauscht wurde.
//
// WARUM: zwischen dem Nachschlagen des Kapitels und dem Einhaengen liegen ein
// Namensdialog und ein Server-Roundtrip. In dieser Zeit kann der leise Nachzug
// (tree/catchup.js) `nav.tree` durch einen neu gebauten Baum ersetzen. Wer das
// vorher gemerkte Kapitel-Objekt weiterbenutzt, haengt den Abschnitt an ein
// Objekt, das nicht mehr gerendert wird: er fehlt in der Sidebar, obwohl er
// sich im Editor oeffnet, und rutscht in `nav.pages` an Position 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treeStructureMethods } from '../../public/js/book/tree/structure.js';
import { treeLoadMethods } from '../../public/js/book/tree/load.js';
import { contentRepo } from '../../public/js/repo/content.js';
import { findChapterItem } from '../../public/js/book/tree/chapter-items.js';

globalThis.window = { ...(globalThis.window || {}), dispatchEvent: () => true, Alpine: { store: () => ({ selectedBookId: '3' }) } };

function chapter(id, pages, extra = {}) {
  return { type: 'chapter', id, name: 'K' + id, priority: 1, depth: 1, parent_id: null, open: false, solo: false, hasChildren: false, pages, ...extra };
}
function page(id, chapterId) {
  return { id, name: 'S' + id, chapter_id: chapterId, priority: 1, chapterName: 'K' + chapterId };
}

// Baum wie nach einem Neubau: gleiche IDs, neue Objekte.
function buildTree() {
  const p1 = page(1, 10);
  const p2 = page(2, 20);
  return {
    tree: [chapter(10, [p1]), chapter(20, [p2])],
    pages: [p1, p2],
  };
}

function makeCtx() {
  const { tree, pages } = buildTree();
  return {
    ...treeStructureMethods,
    ...treeLoadMethods,
    $store: { nav: { tree, pages, selectedBookId: '3' } },
    tokEsts: {},
    _findTreeChapter(id) { return findChapterItem(this.$store.nav.tree, id); },
    _bumpTreeRev() {},
    _rebuildTreeOrderMaps() {},
    _refreshChapterStats() {},
    _persistTreeOpenState() {},
    _bookUsesSingleSectionChapters() { return false; },
    canEdit() { return true; },
    t: (k) => k,
    setStatus() {},
  };
}

function swapTree(ctx) {
  const next = buildTree();
  ctx.$store.nav.tree = next.tree;
  ctx.$store.nav.pages = next.pages;
}

test('_insertCreatedPageIntoTree haengt an das lebende Kapitel, nicht an ein ersetztes', () => {
  const ctx = makeCtx();
  const stale = ctx._findTreeChapter(20);
  swapTree(ctx); // Nachzug waehrend des Namensdialogs
  ctx._insertCreatedPageIntoTree(stale, { id: 3, name: 'Neu', chapter_id: 20, position: 2 });

  const live = ctx._findTreeChapter(20);
  assert.deepEqual(live.pages.map(p => p.id), [2, 3], 'Abschnitt fehlt im gerenderten Kapitel');
  assert.equal(live.open, true, 'Kapitel muss aufgeklappt werden');
  assert.deepEqual(ctx.$store.nav.pages.map(p => p.id), [1, 2, 3],
    'Abschnitt muss in Lesereihenfolge hinter seinem Kapitel stehen, nicht vorne');
});

test('_insertCreatedPageIntoTree haengt nicht doppelt ein, wenn der Nachzug ihn schon brachte', () => {
  const ctx = makeCtx();
  const item = ctx._findTreeChapter(20);
  // Nachzug hat den neuen Abschnitt bereits aus dem Server-Baum geholt.
  const fromServer = page(3, 20);
  item.pages = [...item.pages, fromServer];
  ctx.$store.nav.pages = [...ctx.$store.nav.pages, fromServer];

  const out = ctx._insertCreatedPageIntoTree(item, { id: 3, name: 'S3', chapter_id: 20, position: 2 });
  assert.deepEqual(item.pages.map(p => p.id), [2, 3]);
  assert.deepEqual(ctx.$store.nav.pages.map(p => p.id), [1, 2, 3]);
  assert.equal(out, fromServer, 'liefert den vorhandenen Abschnitt');
});

test('createChapter klappt die Eltern im lebenden Baum auf und fuegt nicht doppelt ein', async () => {
  const ctx = makeCtx();
  ctx.newChapterTitle = 'Unter';
  const prev = contentRepo.createChapter;
  contentRepo.createChapter = async () => {
    // Waehrend des Roundtrips: Nachzug, der das neue Kapitel schon kennt.
    swapTree(ctx);
    const parent = ctx._findTreeChapter(10);
    parent.hasChildren = true;
    ctx.$store.nav.tree.splice(1, 0, chapter(30, [], { parent_id: 10, depth: 2 }));
    return { id: 30, name: 'Unter', position: 1 };
  };
  try {
    await ctx.createChapter({ parentChapterId: 10 });
  } finally {
    contentRepo.createChapter = prev;
  }
  const ids = ctx.$store.nav.tree.map(i => i.id);
  assert.deepEqual(ids, [10, 30, 20], 'neues Kapitel genau einmal, hinter seinem Parent');
  assert.equal(ctx._findTreeChapter(10).open, true, 'Parent im gerenderten Baum aufgeklappt');
});
