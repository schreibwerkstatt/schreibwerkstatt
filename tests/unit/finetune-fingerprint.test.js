'use strict';
// Fingerabdruck eines Fine-Tuning-Sets (db/finetune-exports.js#bookFingerprint):
// mit Buch + User deckt er neben dem Abschnittsstand auch die Analyse ab
// (Figuren, Orte, Szenen, Ereignisse, Beziehungen, Inhaltsangaben …). Eine neue
// Komplettanalyse markiert das Set damit als veraltet.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');

useTmpDb('finetune-fingerprint');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const { bookFingerprint } = require('../../db/finetune-exports');

const U = 'fp@ft.test';
const OTHER = 'other@ft.test';
const B = 7702;
const NOW = '2026-01-01T00:00:00.000Z';
const pages = [{ id: 1, chapter_id: null, updated_at: NOW }];

appUsers.createUser({ email: U, displayName: 'Fritz' });
appUsers.createUser({ email: OTHER, displayName: 'Olga' });
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(B, 'Buch', NOW, NOW);
const fp = () => bookFingerprint(pages, { bookId: B, userEmail: U });

test('ohne Buch-Scope: nur der Abschnittsstand', () => {
  assert.equal(bookFingerprint(pages), bookFingerprint([...pages]));
  assert.notEqual(bookFingerprint(pages), bookFingerprint([{ ...pages[0], updated_at: '2026-01-02T00:00:00.000Z' }]));
});

test('Analyse-Änderungen verschieben den Fingerabdruck', () => {
  let prev = fp();
  const step = (what, fn) => {
    fn();
    const next = fp();
    assert.notEqual(next, prev, what);
    prev = next;
  };
  let figId;
  step('neue Figur', () => {
    figId = db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, 'f1', 'Anna', ?, ?) RETURNING id`)
      .get(B, NOW, U).id;
  });
  step('Figur geändert', () => db.prepare('UPDATE figures SET updated_at = ? WHERE id = ?').run('2026-02-01T00:00:00.000Z', figId));
  step('Figur ausgemustert', () => db.prepare('UPDATE figures SET stale = 1 WHERE id = ?').run(figId));
  step('Ereignis', () => db.prepare(`INSERT INTO figure_events (figure_id, datum, ereignis) VALUES (?, '2020', 'Umzug')`).run(figId));
  step('Ereignis umformuliert', () => db.prepare(`UPDATE figure_events SET ereignis = 'Umzug nach Bern' WHERE figure_id = ?`).run(figId));
  step('Ort', () => db.prepare(`INSERT INTO locations (book_id, loc_id, name, updated_at, user_email) VALUES (?, 'l1', 'Bahnhof', ?, ?)`).run(B, NOW, U));
  step('Szene', () => db.prepare(`INSERT INTO figure_scenes (book_id, user_email, titel, updated_at) VALUES (?, ?, 'Ankunft', ?)`).run(B, U, NOW));
  step('Welt-Fakt', () => db.prepare(`INSERT INTO world_facts (book_id, user_email, kategorie, subjekt, fakt, updated_at) VALUES (?, ?, 'ort', 'Bern', 'liegt an der Aare', ?)`).run(B, U, NOW));
});

test('Analyse eines anderen Users lässt den Fingerabdruck stehen', () => {
  const before = fp();
  db.prepare(`INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, 'f9', 'Fremd', ?, ?)`).run(B, NOW, OTHER);
  assert.equal(fp(), before);
});
