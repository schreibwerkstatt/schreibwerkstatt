// Leseprobe (lib/leseprobe.js): «erste N Kapitel» / «erste N Normseiten»,
// Schnitt nur an Abschnittsgrenzen, Kapitelbaum in Lesereihenfolge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseLeseprobe, leseprobeGroups, leseprobeDocxConfig } = require('../../lib/leseprobe.js');

// Abschnitt mit genau `chars` Zeichen Text.
const page = (id, chars) => ({ p: { id }, pd: { id, html: `<p>${'x'.repeat(chars)}</p>` } });
const ch = (id, parent = null) => ({ id, name: `K${id}`, parent_chapter_id: parent });
const ids = (groups) => groups.flatMap(g => g.pages.map(e => e.p.id));

// Prolog ohne Kapitel · Teil 1 (nur Überschrift) mit K11, K12 · K2 · Nachwort ohne Kapitel · K3
const BOOK = [
  { chapterId: null, chapter: null, pages: [page(1, 1000)] },
  { chapterId: 10, chapter: ch(10), pages: [] },
  { chapterId: 11, chapter: ch(11, 10), pages: [page(2, 1000), page(3, 1000)] },
  { chapterId: 12, chapter: ch(12, 10), pages: [page(4, 1000)] },
  { chapterId: 20, chapter: ch(20), pages: [page(5, 3000)] },
  { chapterId: null, chapter: null, pages: [page(6, 500)] },
  { chapterId: 30, chapter: ch(30), pages: [page(7, 1000)] },
];

test('parseLeseprobe: gültig, leer, ungültig', () => {
  assert.equal(parseLeseprobe(undefined), null);
  assert.equal(parseLeseprobe(null), null);
  assert.deepEqual(parseLeseprobe({ unit: 'chapters', n: 3 }), { unit: 'chapters', n: 3 });
  assert.deepEqual(parseLeseprobe({ unit: 'normseiten', n: '30' }), { unit: 'normseiten', n: 30 });
  assert.equal(parseLeseprobe({ unit: 'woerter', n: 3 }), undefined);
  assert.equal(parseLeseprobe({ unit: 'chapters', n: 0 }), undefined);
  assert.equal(parseLeseprobe({ unit: 'chapters', n: 2.5 }), undefined);
  assert.equal(parseLeseprobe('chapters'), undefined);
});

test('Kapitel: oberstes Kapitel zählt samt Unterkapiteln, Prolog kommt mit', () => {
  const r = leseprobeGroups(BOOK, { unit: 'chapters', n: 1 });
  assert.deepEqual(ids(r.groups), [1, 2, 3, 4]);
  // Überschriften-Gruppe des Teils bleibt erhalten
  assert.ok(r.groups.some(g => g.chapterId === 10 && g.pages.length === 0));
  assert.equal(r.pages, 4);
});

test('Kapitel: nach dem N-ten Kapitel fällt auch kapitelloser Text weg', () => {
  assert.deepEqual(ids(leseprobeGroups(BOOK, { unit: 'chapters', n: 2 }).groups), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(leseprobeGroups(BOOK, { unit: 'chapters', n: 9 }).groups), [1, 2, 3, 4, 5, 6, 7]);
});

test('Kapitel: Buch ohne Kapitel bleibt ganz', () => {
  const flat = [{ chapterId: null, chapter: null, pages: [page(1, 10)] }, { chapterId: null, chapter: null, pages: [page(2, 10)] }];
  assert.deepEqual(ids(leseprobeGroups(flat, { unit: 'chapters', n: 1 }).groups), [1, 2]);
});

test('Normseiten: nie über N, Schnitt zwischen Abschnitten', () => {
  // 1500 Zeichen = 1 Normseite. 4 Normseiten = 6000: 1000+1000+1000+1000 = 4000, +3000 sprengt.
  const r = leseprobeGroups(BOOK, { unit: 'normseiten', n: 4 });
  assert.deepEqual(ids(r.groups), [1, 2, 3, 4]);
  assert.equal(r.chars, 4000);
  // Mitten in einer Gruppe geschnitten: K11 nur mit Abschnitt 2.
  assert.deepEqual(ids(leseprobeGroups(BOOK, { unit: 'normseiten', n: 1 }).groups), [1]);
  assert.deepEqual(ids(leseprobeGroups(BOOK, { unit: 'normseiten', n: 2 }).groups), [1, 2, 3]);
});

test('Normseiten: erster Abschnitt kommt immer mit, keine leere Überschrift am Ende', () => {
  const big = [
    { chapterId: 1, chapter: ch(1), pages: [page(1, 9000)] },
    { chapterId: 2, chapter: ch(2), pages: [] },
    { chapterId: 3, chapter: ch(3, 2), pages: [page(2, 100)] },
  ];
  const r = leseprobeGroups(big, { unit: 'normseiten', n: 1 });
  assert.deepEqual(ids(r.groups), [1]);
  assert.equal(r.groups.length, 1, 'Überschrift von Kapitel 2 ohne folgenden Abschnitt fällt weg');
});

test('Normseiten zählen wie page_stats (Text ohne Tags)', () => {
  const html = '<p><strong>ab</strong>c</p><p>d</p>';
  const g = [{ chapterId: null, chapter: null, pages: [{ p: { id: 1 }, pd: { html } }] }];
  const { htmlToPlainText } = require('../../lib/html-text.js');
  assert.equal(leseprobeGroups(g, { unit: 'normseiten', n: 1 }).chars, htmlToPlainText(html).length);
});

test('Word-Profil der Leseprobe: kein Verzeichnis, keine Titelei-Bausteine', () => {
  const cfg = leseprobeDocxConfig({
    toc: { mode: 'field', depth: 2 },
    frontmatter: { dedication: true, imprint: true, copyright: true, frontMatter: true, authorBio: true, imprintPosition: 'back' },
    title: { mode: 'generated' },
  });
  assert.equal(cfg.toc.mode, 'none');
  assert.equal(cfg.toc.depth, 2);
  for (const k of ['dedication', 'imprint', 'copyright', 'frontMatter', 'authorBio']) assert.equal(cfg.frontmatter[k], false, k);
  assert.equal(cfg.frontmatter.imprintPosition, 'back');
  assert.equal(cfg.title.mode, 'generated');
});
