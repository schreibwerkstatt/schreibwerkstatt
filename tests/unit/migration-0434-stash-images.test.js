'use strict';
// Migration 0434: `page_images` kann einer Ablage-Passage gehören. Bestand bleibt,
// der ID-Zähler auch (eine Bild-ID wird nie zweimal vergeben), Passagen bekommen
// ihre eigene Bildkopie.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const migration = require('../../db/migrations/0434-stash-images.js');

test('Bestand, Zähler und Nachfüllen', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE books (book_id INTEGER PRIMARY KEY);
    CREATE TABLE pages (page_id INTEGER PRIMARY KEY, book_id INTEGER);
    CREATE TABLE book_stash (id INTEGER PRIMARY KEY AUTOINCREMENT, book_id INTEGER, html TEXT);
    CREATE TABLE page_images (id INTEGER PRIMARY KEY AUTOINCREMENT, page_id INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
      mime TEXT NOT NULL DEFAULT 'image/jpeg', width INTEGER, height INTEGER, size INTEGER NOT NULL DEFAULT 0, image BLOB NOT NULL, created_at TEXT NOT NULL DEFAULT '');
    INSERT INTO books VALUES (1), (2);
    INSERT INTO pages VALUES (10, 1), (20, 2);
    INSERT INTO page_images (id, page_id, image) VALUES (3, 10, x'01'), (4, 20, x'02'), (9, 10, x'03');
    DELETE FROM page_images WHERE id = 9;
    INSERT INTO book_stash (book_id, html) VALUES
      (1, '<img src="/content/page-image/3"><img src="/content/page-image/3"><img src="/content/page-image/4"><img src="/content/page-image/9">');
  `);
  db.pragma('foreign_keys = OFF');
  migration.up(db);
  db.pragma('foreign_keys = ON');
  assert.deepEqual(db.prepare('SELECT id, page_id, stash_id FROM page_images ORDER BY id').all(), [
    { id: 3, page_id: 10, stash_id: null }, { id: 4, page_id: 20, stash_id: null }, { id: 10, page_id: null, stash_id: 1 },
  ], 'Kopie bekommt eine neue ID, 9 bleibt vergeben');
  assert.equal(db.prepare('SELECT html FROM book_stash').get().html,
    '<img src="/content/page-image/10"><img src="/content/page-image/10"><img src="/content/page-image/4"><img src="/content/page-image/9">');
  db.prepare('DELETE FROM book_stash').run();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM page_images').get().n, 2);
  assert.throws(() => db.prepare("INSERT INTO page_images (image) VALUES (x'00')").run(), /CHECK/);
  db.close();
});
