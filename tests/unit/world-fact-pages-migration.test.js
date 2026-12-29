'use strict';
// Migration 429: der gemerkte Abschnitt eines Fakts wird sein erster Beleg in der Brücke.
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryDbFromSquashed } = require('./_helpers/tmp-db');

test('Backfill: page_id → Brücke, Spalte weg, Kapitel-Brücke unberührt, zweiter Lauf wirft nicht', () => {
  const db = memoryDbFromSquashed();
  const T = '2026-01-01T00:00:00.000Z';
  // Stand 428 herstellen.
  db.exec('DROP TABLE world_fact_pages');
  db.exec('ALTER TABLE world_facts ADD COLUMN page_id INTEGER REFERENCES pages(page_id) ON DELETE SET NULL');
  db.exec('CREATE INDEX idx_world_facts_page ON world_facts(page_id)');
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, 'B', ?, ?)").run(T, T);
  db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, updated_at) VALUES (5, 1, 'K', ?)").run(T);
  db.prepare("INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (10, 1, 5, 'P', ?)").run(T);
  const fact = db.prepare("INSERT INTO world_facts (id, book_id, kategorie, fakt, page_id, updated_at) VALUES (?, 1, 'ort', ?, ?, ?)");
  fact.run(1, 'x', 10, T); fact.run(2, 'y', null, T);
  db.prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (1, 5)').run();

  const m = require('../../db/migrations/0429-world-fact-pages');
  db.transaction(() => m.up(db))();
  m.up(db);
  assert.deepEqual(db.prepare('SELECT * FROM world_fact_pages').all(), [{ fact_id: 1, page_id: 10 }]);
  assert.ok(!db.prepare('PRAGMA table_info(world_facts)').all().some(c => c.name === 'page_id'));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM world_facts').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM world_fact_chapters').get().n, 1);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  db.prepare('DELETE FROM pages WHERE page_id = 10').run();
  assert.equal(db.prepare('SELECT COUNT(*) n FROM world_facts').get().n, 2, 'gelöschter Abschnitt löst nur den Beleg');
  db.close();
});
