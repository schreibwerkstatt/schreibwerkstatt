// Umbau von nav.tree/nav.pages an EINEM Ort (book/tree/mutate.js): Gate gegen
// direkte Schreiber daneben + der gemeinsame Bauplan der Baum-Eintraege.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addChapter, addSoloPage, removeChapter, removePage, sortTreeItems } from '../../public/js/book/tree/mutate.js';
import { treeBuildMethods } from '../../public/js/book/tree/build.js';
import { filteredTreeCopies } from '../../public/js/book/tree/chapter-items.js';
import { sameData } from '../../public/js/utils/same-data.js';

const JS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../public/js');
const OWNER = 'book/tree/mutate.js';

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));

const FORBIDDEN = [
  [/\bnav(?:'\))?\.(?:tree|pages)\s*=(?!=)/, 'Zuweisung an nav.tree/nav.pages'],
  [/\bnav(?:'\))?\.(?:tree|pages)\.(?:push|pop|shift|unshift|splice|sort|reverse)\(/, 'In-Place-Umbau von nav.tree/nav.pages'],
  [/\bsolo:\s*(?:true|false)\b/, 'handgebautes Baum-Item'],
];
const offences = (src) => FORBIDDEN.filter(([re]) => re.test(src.replace(/^\s*\/\/.*$/gm, ''))).map(([, why]) => why);

test('nur tree/mutate.js baut nav.tree/nav.pages um', () => {
  const bad = [];
  for (const file of walk(JS)) {
    const rel = path.relative(JS, file).split(path.sep).join('/');
    if (rel === OWNER) continue;
    for (const why of offences(fs.readFileSync(file, 'utf8'))) bad.push(`${rel}: ${why}`);
  }
  assert.deepEqual(bad, [], 'Umbau ueber die Funktionen aus public/js/book/tree/mutate.js');
});

test('das Gate greift', () => {
  for (const src of ["this.$store.nav.tree = [];", "Alpine.store('nav').pages = [];", 'nav.pages.splice(1, 1);', "x = { type: 'chapter', solo: false };"]) {
    assert.equal(offences(src).length, 1, src);
  }
  assert.deepEqual(offences('if (nav.tree === tree) nav.pages.filter(Boolean);'), []);
});

function build(nav, server) {
  treeBuildMethods._buildTreeFromResponse.call({
    ...treeBuildMethods, $store: { nav }, t: (k) => k, _treeBookId: '3',
    _loadTreeOpenState: () => ({}), _rebuildTreeOrderMaps() {}, _refreshChapterStats() {},
  }, server, '3');
}
const chapter = (id, position, extra = {}) => ({ id, name: 'K' + id, position, pages: [], subchapters: [], ...extra });

test('lokal angelegte Eintraege sehen aus wie vom Server geladene: der naechste Abgleich laesst den Baum stehen', () => {
  const nav = { tree: [], pages: [] };
  build(nav, { topPages: [], chapters: [chapter(1, 1)] });
  addChapter(nav, { id: 2, name: 'K2', position: 2 });
  addSoloPage(nav, { id: 9, name: 'Vorwort', position: 1, chapter_id: null });
  const before = nav.tree;
  const fresh = { tree: [], pages: [] };
  build(fresh, { topPages: [{ id: 9, name: 'Vorwort', position: 1, chapter_id: null }], chapters: [chapter(1, 1), chapter(2, 2)] });
  const shape = (tree) => tree.map(({ pages, ...it }) => it);
  assert.ok(sameData(shape(before), shape(fresh.tree)));
});

test('addChapter haengt ein schon nachgezogenes Kapitel nicht doppelt ein', () => {
  const nav = { tree: [], pages: [] };
  const first = addChapter(nav, { id: 4, name: 'K4', position: 1 });
  assert.equal(addChapter(nav, { id: 4, name: 'K4', position: 1 }), first);
  assert.equal(nav.tree.length, 1);
});

test('removeChapter/removePage: hasChildren, Wrapper und neue Identitaet der Flat-Liste', () => {
  const nav = { tree: [], pages: [] };
  addChapter(nav, { id: 1, name: 'K1', position: 1 });
  addChapter(nav, { id: 2, name: 'K2', position: 1 }, { depth: 2, parentId: 1, afterChapterId: 1 });
  nav.tree[0].hasChildren = true;
  assert.equal(removeChapter(nav, '2'), true);
  assert.equal(nav.tree[0].hasChildren, false);
  addSoloPage(nav, { id: 9, name: 'Vorwort' });
  const pages = nav.pages;
  assert.equal(removePage(nav, 9), true);
  assert.notEqual(nav.pages, pages);
  assert.deepEqual(nav.tree.map(i => i.id), [1]);
  assert.equal(removePage(nav, 9), false);
});

test('sortTreeItems: unbekannte Items behalten ihre Folge am Ende', () => {
  const nav = { tree: [{ id: 'x' }, { id: 2 }, { id: 'y' }, { id: 1 }] };
  sortTreeItems(nav, new Map([[1, 0], [2, 1]]));
  assert.deepEqual(nav.tree.map(i => i.id), [1, 2, 'x', 'y']);
});

test('filteredTreeCopies: Treffer in der Tiefe bringt alle Vorfahren mit, Original bleibt zu', () => {
  const tree = [
    { id: 1, parent_id: null, open: false, pages: [{ id: 10 }] },
    { id: 2, parent_id: 1, open: false, pages: [] },
    { id: 3, parent_id: 2, open: false, pages: [{ id: 30 }] },
    { id: 4, parent_id: null, open: false, pages: [] },
  ];
  const out = filteredTreeCopies(tree, new Map([[3, [{ id: 30 }]]]));
  assert.deepEqual(out.map(i => [i.id, i.pages.length, i.open]), [[1, 0, true], [2, 0, true], [3, 1, true]]);
  assert.equal(tree[2].open, false);
});
