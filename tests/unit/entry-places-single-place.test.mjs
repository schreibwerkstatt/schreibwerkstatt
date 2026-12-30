// Stelle eines Eintrags in den Listen der Komplettanalyse (DESIGN.md „Stelle eines
// Eintrags", public/js/passage-links.js#entryPlaces, partials/entry-places.html).
//
// Geprueft wird:
//   1. Regel: Abschnitte in Leseordnung, Kapitel nur ohne bekannten Abschnitt.
//   2. Jede Listen-Zeile nutzt das gemeinsame Fragment, keine baut die Stelle selbst.
//   3. Einrücktiefe der Schauplätze innerhalb einer Kapitel-Gruppe.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, stripHtmlComments } from './_helpers/scan.mjs';
import { entryPlaces } from '../../public/js/passage-links.js';
import { ortTiefenInGruppen } from '../../public/js/book/orte-filter.js';

const idx = (ids) => (id) => { const i = ids.indexOf(id); return i < 0 ? 9999 : i; };
const order = { pageIdx: idx([5, 3, 9]), chapterIdx: idx([20, 10]) };
const places = (spec) => entryPlaces(spec, order).map(p => p.ref);
const kap = (chapter_id, name) => ({ chapter_id, name });

test('Abschnitte in Leseordnung, doppelte einmal; das Kapitel entfällt', () => {
  assert.deepEqual(places({ pages: [9, 3, '3', 5], chapters: [kap(10, 'Eins')] }).map(r => [r.type, Number(r.id)]),
    [['seite', 5], ['seite', 3], ['seite', 9]]);
});

test('Sprung zum Wortlaut nur, wo der Name wörtlich fällt', () => {
  const r = places({ pages: [{ page_id: 3, count: 2 }, { page_id: 5, count: 0 }], name: 'Olten' });
  assert.deepEqual(r.map(x => [x.id, x.snippet]), [[5, undefined], [3, 'Olten']]);
});

test('ohne bekannten Abschnitt: Kapitel in Buchfolge', () => {
  assert.deepEqual(places({ pages: [77, null, { page_id: 78, count: 1 }], chapters: [kap(10, 'Eins'), kap(20, 'Zwei')] }).map(r => [r.type, r.name]),
    [['kapitel', 'Zwei'], ['kapitel', 'Eins']]);
  assert.deepEqual(places({ pages: [{ name: '', kapitel: '' }], chapters: [kap(null, '')] }), []);
  assert.deepEqual(places({}), []);
});

test('vermuteter Abschnitt (Bedeutungssuche) zählt nicht: das Kapitel steht da', () => {
  assert.deepEqual(places({ pages: [{ page_id: 3, count: 0, vermutet: true }], chapters: [kap(10, 'Eins')] }).map(r => r.type), ['kapitel']);
});

test('Abschnitt nur mit Namen: Verweis über den Namen', () => {
  assert.deepEqual(places({ pages: [{ name: 'Ankunft', kapitel: 'Eins' }], chapters: [kap(10, 'Eins')] }),
    [{ type: 'seite', name: 'Ankunft', kapitel: 'Eins' }]);
});

test('gruppiert: das eine Kapitel steht im Kopf, mehrere stehen weiter in der Zeile', () => {
  assert.deepEqual(places({ chapters: [kap(10, 'Eins')], grouped: true }), []);
  assert.equal(places({ chapters: [kap(10, 'Eins'), kap(20, 'Zwei')], grouped: true }).length, 2);
  assert.equal(places({ pages: [3], chapters: [kap(10, 'Eins')], grouped: true })[0].type, 'seite');
});

test('jede Liste der Komplettanalyse nutzt das gemeinsame Fragment', () => {
  for (const f of ['figuren', 'orte-list', 'szenen', 'songs', 'ereignisse', 'world-facts', 'figuren-detail-imbuch']) {
    const src = readFileSync(join(REPO_ROOT, 'public/partials', `${f}.html`), 'utf8');
    assert.ok(src.includes('@include entry-places'), f);
    // Der Kapitel-Verweis «erstes Kapitel +N» gehört nur noch ins Fragment.
    assert.ok(!/kapitel\[0\]\.chapter_id|kapitel\.length - 1/.test(stripHtmlComments(src)), f);
  }
});

test('Schauplätze: Einrücken zählt nur Elternorte derselben Gruppe, Zyklen enden', () => {
  const o = (id, parent) => ({ id, parent });
  const t = ortTiefenInGruppen([
    { items: [o('stadt'), o('haus', 'stadt'), o('zimmer', 'haus')] },
    { items: [o('keller', 'haus'), o('a', 'b'), o('b', 'a')] },
  ]);
  assert.deepEqual([...t], [['stadt', 0], ['haus', 1], ['zimmer', 2], ['keller', 0], ['a', 1], ['b', 1]]);
});

test('Kapitel und Abschnitte: eine Kapitel-ID deckt kein Kapitel, das zufällig so heisst', () => {
  const refs = entryPlaces({ all: true, pages: [3], chapters: [kap(10, 'Eins'), kap(20, '10')] }, { ...order, pageChapter: () => 10 }).map(p => p.ref);
  assert.deepEqual(refs.map(r => [r.type, r.id]), [['kapitel', 20], ['seite', 3]]);
});

test('das Kapitel eines Abschnitts wird nur gefragt, wo Kapitel zur Wahl stehen', () => {
  let n = 0;
  const spec = { pages: [5, 3, 9], chapters: [kap(10, 'Eins')] };
  entryPlaces(spec, { ...order, pageChapter: () => { n++; return 10; } });
  assert.equal(n, 0);
  assert.ok(!/pages\?*\.find\(/.test(readFileSync(join(REPO_ROOT, 'public/js/passage-links.js'), 'utf8')), 'kein Durchlauf aller Abschnitte je Nennung');
});
