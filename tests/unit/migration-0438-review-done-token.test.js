'use strict';
// Migration 438: eine alte Schlussnotiz gehoert dem Browser, der sie schrieb.
// Nach einer Namensuebernahme ist das nicht mehr der aktuelle reader_token.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { up } = require('../../db/migrations/0438-review-done-token');

test('Bestandsnotiz nach Reviewer-Uebernahme bleibt fuer den neuen Browser verborgen', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE share_link_reviewers (
    id INTEGER PRIMARY KEY,
    name TEXT,
    reader_token TEXT,
    done_note TEXT
  )`);
  // Vor 438 schrieb Browser A die Notiz. Browser B hat danach denselben
  // Reviewer-Namen uebernommen; nur sein aktueller Token ist noch gespeichert.
  db.prepare('INSERT INTO share_link_reviewers (id, name, reader_token, done_note) VALUES (1, ?, ?, ?)')
    .run('Review', 'browser-b', 'Nur fuer den Autor');

  up(db);

  // Der Urheber ist nicht rekonstruierbar. NULL gibt die Notiz nur dem Owner,
  // statt sie ueber reader_token === done_token an Browser B auszuliefern.
  assert.equal(db.prepare('SELECT done_token FROM share_link_reviewers WHERE id = 1').get().done_token, null);
  db.close();
});
