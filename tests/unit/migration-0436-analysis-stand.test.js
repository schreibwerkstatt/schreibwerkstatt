'use strict';
// Migration 436: «Stand» der Karten für den Bestand.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { up } = require('../../db/migrations/0436-analysis-stand');

test('Erzählprofil ohne auffindbaren Lauf: Stand aus dem jüngsten Kapitelprofil', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE app_users (email TEXT PRIMARY KEY); CREATE TABLE books (book_id INTEGER PRIMARY KEY);
    INSERT INTO app_users VALUES ('a'), ('b'); INSERT INTO books VALUES (1);
    CREATE TABLE job_runs (type TEXT, book_id INT, user_email TEXT, queued_at TEXT, ended_at TEXT, model TEXT, status TEXT);
    CREATE TABLE ai_cost_ledger (source TEXT, type TEXT, book_id INT, user_email TEXT, ts TEXT, model TEXT);
    CREATE TABLE chapter_narrative_profile (book_id INT, user_email TEXT, updated_at TEXT);
    INSERT INTO chapter_narrative_profile VALUES (1, 'a', '2026-03-01T00:00:00.000Z'), (1, 'a', '2026-03-02T00:00:00.000Z'),
      (1, 'b', '2026-03-01T00:00:00.000Z'), (1, NULL, '2026-03-03T00:00:00.000Z'), (1, 'weg', '2026-03-03T00:00:00.000Z'), (9, 'a', '2026-03-03T00:00:00.000Z');
    INSERT INTO job_runs VALUES ('erzaehlprofil', 1, 'b', '2026-04-01T00:00:00.000Z', '2026-04-01T01:00:00.000Z', 'm', 'done')`);
  up(db);
  assert.deepEqual(db.prepare("SELECT user_email u, analysed_at at, model FROM analysis_stand WHERE bereich = 'erzaehlprofil' ORDER BY u").all(), [
    { u: 'a', at: '2026-03-02T00:00:00.000Z', model: null },
    { u: 'b', at: '2026-04-01T01:00:00.000Z', model: 'm' },
  ]);
});
