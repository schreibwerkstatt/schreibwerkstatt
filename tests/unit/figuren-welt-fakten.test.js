'use strict';
// Unit: Figuren-Karte «Im Buch festgehalten» — Welt-Fakten der Kategorien figur/soziolekt
// hängen an der Figur, deren Name das Subjekt ist. Ein Paar-Subjekt («Renate und Stefan»)
// gehört zu beiden Figuren (lib/world-fact-subject.js#subjectParts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('figuren-welt-fakten');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { listFigurenWithDetails } = require('../../db/figures');

const BOOK = 6101;
const USER = 'welt@x.ch';
const now = new Date().toISOString();

function seed() {
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'Autor');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Testbuch', now, now, USER);
  for (const [fig, name] of [['fig_1', 'Stefan'], ['fig_2', 'Renate'], ['fig_3', 'Ben']]) {
    db.prepare('INSERT INTO figures (book_id, fig_id, name, user_email, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(BOOK, fig, name, USER, now);
  }
  const ins = db.prepare(`INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, sort_order, user_email, updated_at)
                          VALUES (?, ?, ?, ?, ?, ?, ?)`);
  ins.run(BOOK, 'figur', 'Renate und Stefan', 'sind seit 1990 verheiratet', 0, USER, now);
  ins.run(BOOK, 'figur', 'Stefan', 'ist Lehrer', 1, USER, now);
  ins.run(BOOK, 'soziolekt', 'Stefan, Oliver', 'reden Aargauer Dialekt', 2, USER, now);
}

test('Paar-Subjekt hängt an jeder genannten Figur', () => {
  seed();
  const byName = new Map(listFigurenWithDetails(BOOK, USER).figuren.map(f => [f.name, f]));
  assert.deepEqual(byName.get('Stefan').welt_fakten.map(w => w.fakt),
    ['sind seit 1990 verheiratet', 'ist Lehrer', 'reden Aargauer Dialekt']);
  assert.deepEqual(byName.get('Renate').welt_fakten.map(w => w.fakt), ['sind seit 1990 verheiratet']);
  assert.deepEqual(byName.get('Ben').welt_fakten, []);
});
