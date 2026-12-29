'use strict';
// Migration 428: bestehende Welt-Fakten bekommen ihren Abschnitt über den Namen — nur wo
// er im Buch eindeutig ist. Ein geratener Abschnitt liesse den Delta-Lauf fremde Fakten ändern.
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryDbFromSquashed } = require('./_helpers/tmp-db');

test('Backfill: eindeutiger Name → page_id, mehrdeutig/unbekannt/leer → NULL', () => {
  const db = memoryDbFromSquashed();
  const T = '2026-01-01T00:00:00.000Z';
  for (const b of [1, 2]) db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'B', ?, ?)").run(b, T, T);
  const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, updated_at) VALUES (?, ?, ?, ?)');
  page.run(10, 1, 'Was macht «Adrian»?', T); page.run(11, 1, 'Prolog', T); page.run(12, 1, 'Prolog', T); page.run(20, 2, 'Ende', T);
  const fact = db.prepare("INSERT INTO world_facts (id, book_id, kategorie, fakt, seite_label, updated_at) VALUES (?, ?, 'ort', 'x', ?, ?)");
  fact.run(1, 1, 'was macht "Adrian"?', T); fact.run(2, 1, 'Prolog', T); fact.run(3, 1, 'Ende', T); fact.run(4, 1, null, T); fact.run(5, 2, 'Ende', T);
  require('../../db/migrations/0428-komplett-page-state').up(db);   // zugleich: zweiter Lauf wirft nicht
  assert.deepEqual(db.prepare('SELECT id, page_id FROM world_facts ORDER BY id').all().map(r => r.page_id), [10, null, null, null, 20]);
  db.close();
});
