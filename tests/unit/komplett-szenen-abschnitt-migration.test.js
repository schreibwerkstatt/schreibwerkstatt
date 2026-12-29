'use strict';
// Migration 431: Szenen und Ereignisse, die nur ihr Kapitel kennen, bekommen den Abschnitt,
// wo er feststeht. Ohne Abschnitt sieht der Delta-Lauf sie nicht und legt sie ein zweites
// Mal an; ein geratener liesse ihn fremde Einträge ausmustern (docs/komplett.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const { memoryDbFromSquashed } = require('./_helpers/tmp-db');

const T = '2026-01-01T00:00:00.000Z';

test('nur wo das Kapitel genau einen Abschnitt hat und keiner gelöscht wurde', () => {
  const db = memoryDbFromSquashed();
  db.prepare("INSERT INTO app_users (email, display_name) VALUES ('a@x.ch', 'A')").run();
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (1, 'B', ?, ?)").run(T, T);
  const ch = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, 1, ?, ?, ?)');
  const pg = db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (?, 1, ?, ?, ?)');
  // 1: ein Abschnitt · 2: zwei · 3: einer, ein zweiter gelöscht · 4: einer, gelöschter kam zurück · 5: leer
  for (const id of [1, 2, 3, 4, 5]) ch.run(id, `K${id}`, id, T);
  pg.run(10, 1, 'a', T); pg.run(20, 2, 'b', T); pg.run(21, 2, 'c', T); pg.run(30, 3, 'd', T); pg.run(40, 4, 'e', T);
  const del = db.prepare('INSERT INTO page_deletions (book_id, page_id, deleted_at, chapter_id, restored_at) VALUES (1, ?, ?, ?, ?)');
  del.run(31, T, 3, null); del.run(41, T, 4, T);
  const sz = db.prepare("INSERT INTO figure_scenes (id, book_id, user_email, titel, chapter_id, page_id, updated_at) VALUES (?, 1, 'a@x.ch', 'S', ?, ?, ?)");
  sz.run(1, 1, null, T); sz.run(2, 2, null, T); sz.run(3, 3, null, T); sz.run(4, 4, null, T); sz.run(5, 5, null, T); sz.run(6, null, null, T); sz.run(7, 1, 20, T);
  db.prepare("INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at) VALUES (1, 1, 'fig_1', 'Anna', 'a@x.ch', ?)").run(T);
  const ev = db.prepare("INSERT INTO figure_events (id, figure_id, datum, ereignis, chapter_id, manually_edited) VALUES (?, 1, '', 'E', ?, ?)");
  ev.run(1, 1, 0); ev.run(2, 2, 0); ev.run(3, 1, 1);
  const { up } = require('../../db/migrations/0431-szenen-abschnitt');
  up(db); up(db);
  assert.deepEqual(db.prepare('SELECT page_id FROM figure_scenes ORDER BY id').pluck().all(), [10, null, null, 40, null, null, 20]);
  assert.deepEqual(db.prepare('SELECT page_id FROM figure_events ORDER BY id').pluck().all(), [10, null, null], 'von Hand Gepflegtes bleibt');
  db.close();
});
