'use strict';
// Migration 418: Altbestand von writing_activity aus den vorhandenen Revisionen.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { up } = require('../../db/migrations/0418-writing-activity');

test('Netto-Deltas je Tag und Quelle; ohne Vorgängerin, Umbau, Import und Offline kein Wert', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE app_users (email TEXT PRIMARY KEY); CREATE TABLE books (book_id INTEGER PRIMARY KEY);
    INSERT INTO app_users VALUES ('a'); INSERT INTO books VALUES (1);
    CREATE TABLE page_revisions (id INTEGER PRIMARY KEY, page_id INT, book_id INT, chars INT, source TEXT, user_email TEXT, client TEXT, summary TEXT, created_at TEXT)`);
  const ins = db.prepare('INSERT INTO page_revisions (page_id, book_id, chars, source, user_email, client, summary, created_at) VALUES (1,1,?,?,?,?,?,?)');
  ins.run(1000, 'main', 'a', null, null, '2026-06-01T08:00:00.000Z');              // keine Vorgängerin
  ins.run(1300, 'main', 'a', 'Chrome · macOS', null, '2026-06-01T09:00:00.000Z');  // +300
  ins.run(9999, 'offline', 'a', null, null, '2026-06-01T09:30:00.000Z');
  ins.run(1250, 'main', 'a', null, null, '2026-06-01T10:00:00.000Z');              // −50
  ins.run(1400, 'focus', 'a', 'Chrome · Android', null, '2026-06-02T10:00:00.000Z'); // +150 mobil
  ins.run(1410, 'main', 'a', 'Pixel 10 Pro · Android', null, '2026-06-03T08:00:00.000Z'); // App
  ins.run(1430, 'main', 'a', 'Chrome (Android)', null, '2026-06-03T09:00:00.000Z');       // Browser
  ins.run(1460, 'main', 'a', 'Android-App', null, '2026-06-03T10:00:00.000Z');            // App ohne Gerätename
  ins.run(100, 'main', 'a', null, 'before split', '2026-06-04T11:00:00.000Z');
  ins.run(5000, 'import', 'a', null, null, '2026-06-04T12:00:00.000Z');
  up(db);
  assert.deepEqual(db.prepare('SELECT date, source, mobile, chars_added a, chars_removed r, saves, estimated FROM writing_activity ORDER BY date, source').all(), [
    { date: '2026-06-01', source: 'main', mobile: 0, a: 300, r: 50, saves: 2, estimated: 1 },
    { date: '2026-06-02', source: 'focus', mobile: 1, a: 150, r: 0, saves: 1, estimated: 1 },
    { date: '2026-06-03', source: 'androidapp', mobile: 1, a: 40, r: 0, saves: 2, estimated: 1 },
    { date: '2026-06-03', source: 'main', mobile: 1, a: 20, r: 0, saves: 1, estimated: 1 },
  ]);
});
