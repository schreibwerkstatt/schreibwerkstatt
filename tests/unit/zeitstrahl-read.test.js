'use strict';
// Lese-Aufbereitung von GET /figures/zeitstrahl (lib/zeitstrahl-read.js):
// Lazy-Parse mit «unsicher», Altersangaben → Jahr über das Geburtsjahr der Figur,
// Chronologie in zwei Lesarten (sicher / inkl. geschätzter).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  fillLazyDatum, parseAgeLabel, resolveAgeLabels, computeChronology, readingOrdinalMap,
} = require('../../lib/zeitstrahl-read');

test('fillLazyDatum: «ca. 1985» bekommt Jahr UND unsicher', () => {
  const rows = [{ datum_label: 'ca. 1985', datum_year: null, datum_month: null, datum_day: null, story_tag: null, datum_unsicher: 0 }];
  fillLazyDatum(rows);
  assert.equal(rows[0].datum_year, 1985);
  assert.equal(rows[0].datum_unsicher, 1);
});

test('fillLazyDatum: sicheres Label bleibt sicher, strukturierte Zeilen bleiben unberührt', () => {
  const rows = [
    { datum_label: '1985', datum_year: null, datum_month: null, datum_day: null, story_tag: null, datum_unsicher: 0 },
    { datum_label: 'ca. 1990', datum_year: 1991, datum_unsicher: 0 },
  ];
  fillLazyDatum(rows);
  assert.equal(rows[0].datum_year, 1985);
  assert.equal(rows[0].datum_unsicher, 0);
  assert.equal(rows[1].datum_year, 1991, 'vorhandenes Jahr wird nicht überschrieben');
});

test('parseAgeLabel: deutsche und englische Formen', () => {
  assert.deepEqual(parseAgeLabel('mit 13'), { age: 13, name: null });
  assert.deepEqual(parseAgeLabel('Im Alter von 16 Jahren'), { age: 16, name: null });
  assert.deepEqual(parseAgeLabel('13-jährig'), { age: 13, name: null });
  assert.deepEqual(parseAgeLabel('als Sandra 12 war'), { age: 12, name: 'Sandra' });
  assert.deepEqual(parseAgeLabel('als Sandra 12 Jahre alt war'), { age: 12, name: 'Sandra' });
  assert.deepEqual(parseAgeLabel('aged 7'), { age: 7, name: null });
  assert.deepEqual(parseAgeLabel('when Tom was 9'), { age: 9, name: 'Tom' });
});

test('parseAgeLabel: keine Altersangabe → null', () => {
  for (const l of ['mit 13 Freunden', 'Später', 'unbekannt', '1999', 'mit 200', '', null]) {
    assert.equal(parseAgeLabel(l), null, String(l));
  }
});

const fig = (rowId, name, kurzname = null) => ({ rowId, name, kurzname });

test('resolveAgeLabels: einzige verknüpfte Figur mit Geburtsjahr → Jahr, unsicher, markiert', () => {
  const ev = { datum_label: 'mit 13', datum_year: null, story_tag: null, figuren: [fig(1, 'Sandra Keller'), fig(2, 'Tom')] };
  resolveAgeLabels([ev], new Map([[1, 1986]]));
  assert.equal(ev.datum_year, 1999);
  assert.equal(ev.datum_unsicher, 1);
  assert.equal(ev.datum_aus_alter, true);
});

test('resolveAgeLabels: genannter Name entscheidet unter mehreren', () => {
  const sharp = { datum_label: 'als Strauss 12 war', datum_year: null, story_tag: null, figuren: [fig(1, 'Eva Strauß'), fig(2, 'Tom')] };
  resolveAgeLabels([sharp], new Map([[1, 1986], [2, 1990]]));
  assert.equal(sharp.datum_year, 1998, 'ß und ss sind ein Name');
  const ev = { datum_label: 'als Sandra 12 war', datum_year: null, story_tag: null, figuren: [fig(1, 'Sandra Keller'), fig(2, 'Tom Keller')] };
  resolveAgeLabels([ev], new Map([[1, 1986], [2, 1960]]));
  assert.equal(ev.datum_year, 1998);
});

test('resolveAgeLabels: mehrdeutig oder ohne Geburtsjahr → bleibt undatiert', () => {
  const zwei = { datum_label: 'mit 13', datum_year: null, story_tag: null, figuren: [fig(1, 'A'), fig(2, 'B')] };
  const ohne = { datum_label: 'mit 13', datum_year: null, story_tag: null, figuren: [fig(3, 'C')] };
  const fremd = { datum_label: 'als Lena 5 war', datum_year: null, story_tag: null, figuren: [fig(1, 'A')] };
  resolveAgeLabels([zwei, ohne, fremd], new Map([[1, 1980], [2, 1970]]));
  for (const e of [zwei, ohne, fremd]) {
    assert.equal(e.datum_year, null);
    assert.equal(e.datum_aus_alter, undefined);
  }
});

test('resolveAgeLabels: datierte Ereignisse bleiben unberührt', () => {
  const ev = { datum_label: 'mit 13', datum_year: 2001, story_tag: null, figuren: [fig(1, 'A')] };
  resolveAgeLabels([ev], new Map([[1, 1980]]));
  assert.equal(ev.datum_year, 2001);
});

const EVENTS = [
  { datum_year: 1990, datum_unsicher: false, kapitel: ['Zwei'], chapter_ids: [2] },
  { datum_year: 1995, datum_ende_year: 1998, datum_unsicher: false, kapitel: ['Eins'], chapter_ids: [1] },
  { datum_year: 1980, datum_unsicher: true, kapitel: ['Eins'], chapter_ids: [1] },
  { datum_year: 0, datum_unsicher: false, kapitel: ['Eins'], chapter_ids: [1] },
];

test('computeChronology: sicher ohne geschätzte, Jahr 0 zählt nie', () => {
  const ordinal = readingOrdinalMap([{ type: 'chapter', id: 1, children: [] }, { type: 'chapter', id: 2, children: [] }]);
  const c = computeChronology(EVENTS, ordinal);
  assert.equal(c.minYear, 1990);
  assert.equal(c.maxYear, 1998);
  assert.deepEqual(c.chapters.map(x => x.chapter_id), [1, 2], 'Lese-Reihenfolge');
  assert.deepEqual(c.chapters[0], { chapter_id: 1, name: 'Eins', minYear: 1995, maxYear: 1998 });
});

test('computeChronology: inkl. geschätzter erweitert die Spanne', () => {
  const c = computeChronology(EVENTS, new Map(), { includeEstimated: true });
  assert.equal(c.minYear, 1980);
  assert.equal(c.chapters.find(x => x.chapter_id === 1).minYear, 1980);
});

test('computeChronology: nichts Passendes → null; Spannen-Ende vor Start zählt nicht', () => {
  assert.equal(computeChronology([{ datum_year: 1990, datum_unsicher: true }], new Map()), null);
  const c = computeChronology([{ datum_year: 1990, datum_ende_year: 1950, datum_unsicher: false }], new Map());
  assert.equal(c.maxYear, 1990);
});
