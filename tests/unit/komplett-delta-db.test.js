'use strict';
// Lesepfade der Komplettanalyse-Indikation (db/komplett-delta.js). Die Rechenlogik
// darüber (lib/komplett-delta.js) testet komplett-delta.test.mjs; hier steht, was
// docs/komplett.md «Lohnt sich ein Lauf?» der Datenbasis abverlangt:
//   - Basis = jüngste page_revisions-Zeile bis zum Laufstart (Retention kann sie
//     älter machen — `baseAt` geht mit zurück, damit der Aufrufer `approx` setzt).
//   - Ein Abschnitt ohne Basis zählt als ganz neu (erste Revision nach dem Lauf).
//   - Seither gelöschte Abschnitte zählen mit, wiederhergestellte nicht.
//   - Letzter Lauf = letzter erfolgreicher (Buch + User).

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('komplett-delta-db');

const { db } = require('../../db/connection');
require('../../db/migrations');
const { lastKomplettRun, revisionBaselines, deletionsSince } = require('../../db/komplett-delta');

// Reiner Lesepfad-Test: Seiten/Bücher als FK-Ziele sind hier nicht Gegenstand.
db.pragma('foreign_keys = OFF');

const RUN_AT = '2026-06-01T12:00:00.000Z';
let _revId = 0;
function rev(pageId, createdAt, html) {
  _revId++;
  db.prepare(`INSERT INTO page_revisions (id, page_id, book_id, body_html, source, created_at)
              VALUES (?, ?, 1, ?, 'main', ?)`).run(_revId, pageId, html, createdAt);
}

test('revisionBaselines: jüngste Revision bis zum Laufstart ist die Basis, spätere zählen nicht', () => {
  rev(10, '2026-05-01T00:00:00.000Z', '<p>alt</p>');
  rev(10, '2026-05-31T00:00:00.000Z', '<p>gelesen</p>');
  rev(10, '2026-06-02T00:00:00.000Z', '<p>nach dem Lauf</p>');
  const m = revisionBaselines([10], RUN_AT);
  assert.deepEqual(m.get(10), { html: '<p>gelesen</p>', baseAt: '2026-05-31T00:00:00.000Z' });
});

test('revisionBaselines: Revision genau zum Laufstart gehört zur Basis', () => {
  rev(11, RUN_AT, '<p>exakt</p>');
  assert.equal(revisionBaselines([11], RUN_AT).get(11).html, '<p>exakt</p>');
});

test('revisionBaselines: gleiche Zeit → die grössere id gewinnt', () => {
  rev(12, '2026-05-20T00:00:00.000Z', '<p>erste</p>');
  rev(12, '2026-05-20T00:00:00.000Z', '<p>zweite</p>');
  assert.equal(revisionBaselines([12], RUN_AT).get(12).html, '<p>zweite</p>');
});

test('revisionBaselines: ausgedünnte Basis bleibt mit ihrem echten Zeitpunkt erkennbar', () => {
  rev(13, '2026-03-01T00:00:00.000Z', '<p>sehr alt</p>');
  assert.equal(revisionBaselines([13], RUN_AT).get(13).baseAt, '2026-03-01T00:00:00.000Z');
});

test('revisionBaselines: erste Revision nach dem Lauf → created; gar keine → unknown', () => {
  rev(14, '2026-06-05T00:00:00.000Z', '<p>neu</p>');
  const m = revisionBaselines([14, 15], RUN_AT);
  assert.deepEqual(m.get(14), { created: true });
  assert.deepEqual(m.get(15), { unknown: true });
});

test('deletionsSince: nur nach dem Lauf gelöschte, nicht wiederhergestellte Abschnitte desselben Buchs', () => {
  const del = db.prepare(`INSERT INTO page_deletions (book_id, page_id, page_name, deleted_at, body_html, restored_at)
                          VALUES (?, ?, 'S', ?, ?, ?)`);
  del.run(7, 1, '2026-05-30T00:00:00.000Z', '<p>vorher</p>', null);          // vor dem Lauf
  del.run(7, 2, '2026-06-03T00:00:00.000Z', '<p>12345</p>', null);           // zählt (12 Zeichen HTML)
  del.run(7, 3, '2026-06-04T00:00:00.000Z', '<p>abc</p>', null);             // zählt (10 Zeichen)
  del.run(7, 4, '2026-06-04T00:00:00.000Z', '<p>zurück</p>', '2026-06-05T00:00:00.000Z'); // wiederhergestellt
  del.run(8, 5, '2026-06-04T00:00:00.000Z', '<p>anderes Buch</p>', null);    // fremdes Buch
  del.run(7, 6, '2026-06-04T00:00:00.000Z', null, null);                       // ohne Body: zählt, Länge 0
  const r = deletionsSince(7, RUN_AT);
  assert.equal(r.n, 3);
  assert.equal(r.html_len, '<p>12345</p>'.length + '<p>abc</p>'.length);
});

test('deletionsSince: nichts gelöscht → n 0, Länge 0 (nicht null)', () => {
  assert.deepEqual({ ...deletionsSince(99, RUN_AT) }, { n: 0, html_len: 0 });
});

test('lastKomplettRun: letzter erfolgreicher Komplett-Lauf für Buch + User, andere Typen/Status/User zählen nicht', () => {
  const EMAIL = 'k@d.ch';
  db.prepare(`INSERT INTO app_users (email) VALUES (?)`).run(EMAIL);
  const run = db.prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
                          VALUES (?, ?, 3, ?, ?, ?, ?, ?)`);
  const at = (d) => `2026-06-${d}T00:00:00.000Z`;
  run.run('ok-alt', 'komplett-analyse', EMAIL, 'done', at('01'), at('01'), at('01'));
  run.run('ok-neu', 'komplett-analyse', EMAIL, 'done', at('05'), at('05'), at('05'));
  run.run('kaputt', 'komplett-analyse', EMAIL, 'error', at('09'), at('09'), at('09'));
  run.run('review', 'review', EMAIL, 'done', at('10'), at('10'), at('10'));
  run.run('fremd', 'komplett-analyse', null, 'done', at('11'), at('11'), at('11'));
  const r = lastKomplettRun(3, EMAIL);
  assert.equal(r.job_id, 'ok-neu');
  assert.equal(r.started_at, at('05'));
  assert.equal(lastKomplettRun(4, EMAIL), null, 'anderes Buch: kein Lauf');
});
