// Block-Modell des Bucheditors: aus der server-seitig vorsortierten Page-Liste
// wird eine Sequenz `[chapter-header, page, page, …, chapter-header, page, …]`.
// Solo-Pages (chapterId = null) erzeugen KEIN Chapter-Header, fließen direkt
// als Page-Blöcke ein. Pro Page wird ein Block mit dirty/saving/_rev-Felder
// initialisiert.

import test from 'node:test';
import assert from 'node:assert/strict';

// DOM-Stubs vor Modul-Import — utils.js → stripFocusArtefacts nutzt
// document.createElement. Pass-through für unsere reinen HTML-Strings reicht.
globalThis.window = globalThis.window || {
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {},
};
globalThis.document = globalThis.document || {
  createElement: () => {
    const el = {
      _html: '',
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = v; },
      querySelectorAll: () => [],
      querySelector: () => null,
      appendChild: () => {},
      replaceChildren: () => {},
    };
    return el;
  },
};

const { buildBlocksFromPages } = await import('../../public/js/cards/book-editor-card.js');

test('buildBlocksFromPages: leeres Input → leeres Array', () => {
  assert.deepEqual(buildBlocksFromPages([]), []);
  assert.deepEqual(buildBlocksFromPages(null), []);
});

test('buildBlocksFromPages: Pages mit Kapiteln → Chapter-Header pro Kapitelwechsel', () => {
  const pages = [
    { pageId: 1, pageName: 'A', chapterId: 10, chapterName: 'K1', html: '<p>a</p>', updated_at: 't1' },
    { pageId: 2, pageName: 'B', chapterId: 10, chapterName: 'K1', html: '<p>b</p>', updated_at: 't2' },
    { pageId: 3, pageName: 'C', chapterId: 20, chapterName: 'K2', html: '<p>c</p>', updated_at: 't3' },
  ];
  const blocks = buildBlocksFromPages(pages);
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].kind, 'chapter');
  assert.equal(blocks[0].chapterId, 10);
  assert.equal(blocks[0].name, 'K1');
  assert.equal(blocks[1].kind, 'page');
  assert.equal(blocks[1].pageId, 1);
  assert.equal(blocks[2].kind, 'page');
  assert.equal(blocks[2].pageId, 2);
  assert.equal(blocks[3].kind, 'chapter');
  assert.equal(blocks[3].chapterId, 20);
  assert.equal(blocks[4].pageId, 3);
});

test('buildBlocksFromPages: Solo-Pages (chapterId=null) → kein Chapter-Header davor', () => {
  const pages = [
    { pageId: 1, pageName: 'Solo', chapterId: null, html: '<p>x</p>', updated_at: 't1' },
    { pageId: 2, pageName: 'A', chapterId: 10, chapterName: 'K1', html: '<p>a</p>', updated_at: 't2' },
  ];
  const blocks = buildBlocksFromPages(pages);
  assert.equal(blocks[0].kind, 'page');
  assert.equal(blocks[0].pageId, 1);
  assert.equal(blocks[1].kind, 'chapter');
  assert.equal(blocks[2].kind, 'page');
  assert.equal(blocks[2].pageId, 2);
});

test('buildBlocksFromPages: Page-Block hat Initial-Flags + originalHtml-Snapshot', () => {
  const pages = [{ pageId: 7, pageName: 'P', chapterId: null, html: '<p>hi</p>', updated_at: 'X' }];
  const [block] = buildBlocksFromPages(pages);
  assert.equal(block.kind, 'page');
  assert.equal(block.dirty, false);
  assert.equal(block.saving, false);
  assert.equal(block.conflict, null);
  assert.equal(block.saveError, '');
  assert.equal(block.savedAt, null);
  assert.equal(block._rev, 0);
  assert.equal(block.originalUpdatedAt, 'X');
  assert.equal(block.originalHtml, block.html);
});

test('buildBlocksFromPages: aufeinanderfolgende Pages im selben Kapitel → NUR ein Header', () => {
  const pages = [
    { pageId: 1, pageName: 'A', chapterId: 10, chapterName: 'K1', html: '', updated_at: '' },
    { pageId: 2, pageName: 'B', chapterId: 10, chapterName: 'K1', html: '', updated_at: '' },
    { pageId: 3, pageName: 'C', chapterId: 10, chapterName: 'K1', html: '', updated_at: '' },
  ];
  const blocks = buildBlocksFromPages(pages);
  const headers = blocks.filter(b => b.kind === 'chapter');
  assert.equal(headers.length, 1);
  assert.equal(headers[0].chapterId, 10);
});

test('buildBlocksFromPages: erster gleichnamiger und einziger Abschnitt → dupTitle', () => {
  const blocks = buildBlocksFromPages([
    { pageId: 1, pageName: 'Kapitel 1', chapterId: 10, chapterName: 'Kapitel 1', html: '<p>a</p>' },
    { pageId: 2, pageName: 'Kapitel 1', chapterId: 10, chapterName: 'Kapitel 1', html: '<p>b</p>' },
    { pageId: 3, pageName: 'Szene', chapterId: 20, chapterName: 'Kapitel 2', html: '<p>c</p>' },
    { pageId: 4, pageName: 'Szene 1', chapterId: 30, chapterName: 'Kapitel 3', html: '<p>d</p>' },
    { pageId: 5, pageName: 'Szene 2', chapterId: 30, chapterName: 'Kapitel 3', html: '<p>e</p>' },
  ]);
  const pages = blocks.filter(b => b.kind === 'page');
  // Kapitel 2 hat nur «Szene» → Kapitelname traegt sie; Kapitel 3 hat zwei → beide behalten ihren Namen.
  assert.deepEqual(pages.map(b => b.dupTitle), [true, false, true, false, false]);
});
