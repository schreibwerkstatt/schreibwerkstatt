'use strict';
// lib/proper-names.js: welche Einträge der Figuren-/Ortsliste Eigennamen sind.
// Die Fälle stammen aus Prod-Büchern — dort fielen Beschreibungen („Küche der
// WG", „Lillis Mutter") samt ihrer Allerweltswörter aus Wortliste und
// Wiederholungs-Metrik.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('proper-names');

const { db } = require('../../db/connection');
require('../../db/migrations');
const { properNames, loadBookProperNames } = require('../../lib/proper-names');

test('properNames: Figuren — Namen ja, Beschreibungen und Beziehungen nein', () => {
  const figures = [
    { name: 'Liliane', kurzname: 'Lilli' },
    { name: 'Thomas', kurzname: 'Tom' },
    { name: 'Ludwig van Beethoven', kurzname: null },
    { name: 'Ursula von der Leyen', kurzname: null },
    { name: 'Lillis Mutter', kurzname: 'Mama' },
    { name: 'Lillis Doktorvater', kurzname: 'Doktorvater' },
    { name: 'Kumpel aus der Bar', kurzname: null },
    { name: 'Lillis frühere Dating-App-Bekanntschaft', kurzname: null },
    { name: 'Der Alte', kurzname: null },
    { name: 'The Doctor', kurzname: null },
  ];
  assert.deepEqual(properNames({ figures }), [
    'Liliane', 'Lilli', 'Thomas', 'Tom', 'Ludwig van Beethoven', 'Ursula von der Leyen',
  ]);
});

test('properNames: Orte — nur Stadt/Region/Landschaft, ohne Beschreibung', () => {
  const locations = [
    { name: 'Basel', typ: 'stadt' },
    { name: 'Stein am Rhein', typ: 'stadt' },
    { name: 'Rhein / Rheinpromenade', typ: 'landschaft' },
    { name: 'Kanton Solothurn', typ: 'region' },
    { name: 'Feld bei der Scheune', typ: 'landschaft' },
    { name: 'Küche der WG', typ: 'raum' },
    { name: 'Krankenhaus', typ: 'gebaeude' },
    { name: 'Spielplatz', typ: 'andere' },
    { name: 'Olten', typ: null },
  ];
  assert.deepEqual(properNames({ locations }), [
    'Basel', 'Stein am Rhein', 'Rhein / Rheinpromenade', 'Kanton Solothurn',
  ]);
});

test('loadBookProperNames: liest beide Listen ohne veraltete Einträge, keine Szenentitel', async () => {
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, 'B', '2026-01-01', '2026-01-01')").run();
  const fig = db.prepare('INSERT INTO figures (book_id, fig_id, name, kurzname, updated_at, stale) VALUES (1, ?, ?, ?, ?, ?)');
  fig.run('f1', 'Charlotte', 'Lotte', '2026-01-01', 0);
  fig.run('f2', 'Lottes Mutter', 'Mama', '2026-01-01', 0);
  fig.run('f3', 'Verworfen', null, '2026-01-01', 1);
  const loc = db.prepare('INSERT INTO locations (book_id, loc_id, name, typ, updated_at) VALUES (1, ?, ?, ?, ?)');
  loc.run('l1', 'Basel', 'stadt', '2026-01-01');
  loc.run('l2', 'Wohnzimmer der WG (Couch)', 'raum', '2026-01-01');
  db.prepare("INSERT INTO figure_scenes (book_id, titel, updated_at) VALUES (1, 'Morgen auf der Couch: Tränen vor Glück', '2026-01-01')").run();

  const names = loadBookProperNames(1);
  assert.deepEqual(names.sort(), ['Basel', 'Charlotte', 'Lotte']);
  const { nameStopwords } = await import('../../public/js/shared/style-analysis.js');
  const words = nameStopwords(names);
  for (const w of ['couch', 'mutter', 'mama', 'tränen', 'glück', 'morgen', 'wohnzimmer']) {
    assert.equal(words.has(w), false, w);
  }
});
