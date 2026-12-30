'use strict';
// Geocode-Resolve-Cache (locations.geo_query/geo_land) und Koordinaten: was die
// Komplettanalyse (saveOrteToDb) davon behält und was der Verortungs-Job schreibt.
// Reine DB-Logik (kein AI-Mock noetig). Umbenennung und Entfernen durch den Autor laufen
// ort-granular: locations-manual.test.js, tests/unit/location-coords-patch.test.js.

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { bootstrap } = require('./_helpers/setup');

const BOOK = 9100;
let ctx, db, dbSchema, persistCoords;

before(() => {
  ctx = bootstrap();
  db = require('../../db/connection').db;
  dbSchema = ctx.dbSchema;
  // Nach bootstrap requiren — der Job zieht ./shared (Job-Queue) mit rein.
  persistCoords = require('../../routes/jobs/geocode')._persistCoords;
  ctx.dbSeed.setBook({ books: [{ id: BOOK, name: 'Geo-Cache-Test' }] });
});
after(() => ctx.cleanup());
beforeEach(() => { db.prepare('DELETE FROM locations WHERE book_id = ?').run(BOOK); });

const getLoc = (locId) =>
  db.prepare('SELECT id, geo_query, geo_land, lat, lng FROM locations WHERE book_id = ? AND loc_id = ?').get(BOOK, locId);
// Simuliert _persistResolved des Resolve-Jobs.
const setGeo = (locId, q, land) =>
  db.prepare('UPDATE locations SET geo_query = ?, geo_land = ? WHERE book_id = ? AND loc_id = ?').run(q, land, BOOK, locId);

const analyse = (...orte) => dbSchema.saveOrteToDb(BOOK, orte, null);
const pin = (locId, lat, lng) =>
  db.prepare('UPDATE locations SET lat = ?, lng = ? WHERE book_id = ? AND loc_id = ?').run(lat, lng, BOOK, locId);

test('Neuer Lauf ohne Koordinaten: Position und Cache bleiben', () => {
  analyse({ id: 'a', name: 'Olten' });
  pin('a', 47.35, 7.9);
  setGeo('a', 'Olten', 'ch');

  analyse({ id: 'a', name: 'Olten', lat: null, lng: null });
  const r = getLoc('a');
  assert.equal(r.lat, 47.35);
  assert.equal(r.geo_query, 'Olten');
  assert.equal(r.geo_land, 'ch');
});

test('Neuer Lauf mit neuer loc_id: Position und Cache folgen dem Ort über den Namen', () => {
  analyse({ id: 'a', name: 'Olten' });
  pin('a', 47.35, 7.9);
  setGeo('a', 'Olten', 'ch');

  // Die Analyse vergibt die loc_id neu (a → b), gleicher Name.
  analyse({ id: 'b', name: 'Olten' });
  assert.equal(getLoc('a'), undefined);
  const r = getLoc('b');
  assert.equal(r.geo_query, 'Olten');
  assert.equal(r.geo_land, 'ch');
  assert.equal(r.lat, 47.35);
});

// --- _persistCoords: der Job ist SSoT der Verortung (nicht der Client) --------

test('_persistCoords schreibt lat/lng und laesst den Resolve-Cache unberuehrt', () => {
  analyse({ id: 'a', name: 'Olten' });
  setGeo('a', 'Olten', 'ch');           // simuliert _persistResolved (laeuft vor dem Lookup)
  assert.equal(getLoc('a').lat, null);  // noch unverortet

  persistCoords([{ row_id: getLoc('a').id, lat: 47.35, lng: 7.9 }], BOOK, null);

  const r = getLoc('a');
  assert.equal(r.lat, 47.35);
  assert.equal(r.lng, 7.9);
  assert.equal(r.geo_query, 'Olten');   // Cache bleibt erhalten
  assert.equal(r.geo_land, 'ch');
});

test('_persistCoords ist auf book_id + user_email + Zeile gescoped', () => {
  analyse({ id: 'a', name: 'Olten' });

  // Falscher User → kein Update (Row gehoert user_email IS NULL).
  persistCoords([{ row_id: getLoc('a').id, lat: 1, lng: 2 }], BOOK, 'fremd@example.com');
  assert.equal(getLoc('a').lat, null);

  // Falsches Buch → kein Update.
  persistCoords([{ row_id: getLoc('a').id, lat: 1, lng: 2 }], BOOK + 1, null);
  assert.equal(getLoc('a').lat, null);

  // Korrekter Scope → Update.
  persistCoords([{ row_id: getLoc('a').id, lat: 47.35, lng: 7.9 }], BOOK, null);
  assert.equal(getLoc('a').lat, 47.35);
});

test('_persistCoords überschreibt keine inzwischen von Hand gesetzte Position', () => {
  analyse({ id: 'a', name: 'Olten' }, { id: 'b', name: 'Badi' });
  // Während des Laufs zieht der User «b» von Hand.
  db.prepare("UPDATE locations SET lat = 1, lng = 2 WHERE book_id = ? AND loc_id = 'b'").run(BOOK);
  const written = persistCoords([
    { row_id: getLoc('a').id, lat: 47.35, lng: 7.9, fallback: 'Olten' },
    { row_id: getLoc('b').id, lat: 47.36, lng: 7.91 },
  ], BOOK, null);
  assert.deepEqual([...written], [getLoc('a').id]);
  assert.equal(getLoc('b').lat, 1);
  const a = db.prepare("SELECT geo_fallback FROM locations WHERE book_id = ? AND loc_id = 'a'").get(BOOK);
  assert.equal(a.geo_fallback, 'Olten');
});
