'use strict';
// Unit: Schauplatz-Karte «Im Buch festgehalten» — Buchfakten der Kategorie `ort` hängen am
// Schauplatz, dessen Name das Subjekt ist (db/world-facts-by-name.js, geteilt mit der Figur).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('orte-buchfakten');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { listLocationsForBook } = require('../../db/locations-read');

const BOOK = 6102;
const USER = 'ort@x.ch';
const OTHER = 'fremd@x.ch';
const now = new Date().toISOString();

test('Orts-Angaben hängen am Schauplatz gleichen Namens', () => {
  const user = db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)');
  user.run(USER, 'Autor');
  user.run(OTHER, 'Fremd');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Testbuch', now, now, USER);
  const loc = db.prepare('INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)');
  ['Toms Wohnung', 'Rhein / Rheinpromenade', 'Aufzug und Flur', 'Bar'].forEach((n, i) => loc.run(BOOK, `ort_${i + 1}`, n, USER, now));
  const ins = db.prepare(`INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, sort_order, user_email, updated_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`);
  ins.run(BOOK, 'ort', 'toms  wohnung', 'liegt im dritten Stock', 0, USER, now);
  ins.run(BOOK, 'ort', 'Rheinpromenade', 'wird abends bewacht', 1, USER, now);
  ins.run(BOOK, 'ort', 'Aufzug', 'ist eng', 2, USER, now);
  ins.run(BOOK, 'objekt', 'Bar', 'ist aus Holz', 3, USER, now);
  ins.run(BOOK, 'ort', 'Bar', 'gehört jemand anderem', 4, OTHER, now);
  ins.run(BOOK, 'ort', 'Toms Wohnung und Bar', 'liegen in Basel', 5, USER, now);

  const facts = new Map(listLocationsForBook(BOOK, USER).orte.map(o => [o.name, o.welt_fakten.map(w => w.fakt)]));
  assert.deepEqual(facts.get('Toms Wohnung'), ['liegt im dritten Stock', 'liegen in Basel']);
  assert.deepEqual(facts.get('Rhein / Rheinpromenade'), ['wird abends bewacht'], 'Doppelname zählt mit jedem Teil');
  assert.deepEqual(facts.get('Aufzug und Flur'), [], '«und» im Ortsnamen trennt nicht');
  assert.deepEqual(facts.get('Bar'), ['liegen in Basel'], 'nur Kategorie ort, nur eigene Angaben');
});
