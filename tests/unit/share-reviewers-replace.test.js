'use strict';
// Reviewer-Liste eines Review-Links ersetzen (db/share-review.js#replaceReviewers):
// Bestand mit Umlaut-Varianten und der gemeinsame Deckel mit Selbsteinträgen.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('share-reviewers-replace');
const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const { seedBook } = require('../integration/_helpers/db-seed');
const review = require('../../db/share-review');

require('../../db/app-users').createUser({ email: 'o@x.test', displayName: 'O' });
seedBook({ id: 1, name: 'B', user: 'o@x.test', role: 'owner', now: '2026-01-01T00:00:00.000Z' });
let n = 0;
function link(names) {
  const token = `tok${String(++n).padStart(19, '0')}`;
  db.prepare("INSERT INTO share_links (token, kind, book_id, owner_email, mode) VALUES (?, 'book', 1, 'o@x.test', 'review')").run(token);
  names.forEach((name, i) => db.prepare('INSERT INTO share_link_reviewers (share_token, name, position) VALUES (?, ?, ?)').run(token, name, i));
  return token;
}
const rows = (t) => db.prepare('SELECT id, name FROM share_link_reviewers WHERE share_token = ? ORDER BY position').all(t);

test('zwei Schreibweisen im Bestand: die gewählte bleibt, die andere fällt', () => {
  const t = link(['Ömer', 'ömer']);
  const keep = rows(t)[1].id;
  review.replaceReviewers(t, ['ömer']);
  assert.deepEqual(rows(t), [{ id: keep, name: 'ömer' }]);
});

test('Deckel gilt für Liste und Selbsteinträge zusammen; Selbsteinträge bleiben', () => {
  const t = link(['Selbst 1', 'Selbst 2']);
  const list = Array.from({ length: review.REVIEWERS_MAX }, (_, i) => `Name ${i}`);
  review.replaceReviewers(t, list, { knownIds: [] });
  const after = rows(t).map(r => r.name);
  assert.equal(after.length, review.REVIEWERS_MAX);
  assert.ok(after.includes('Selbst 1') && after.includes('Selbst 2'));
});
