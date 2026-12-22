'use strict';
// Buchung am Lektorat-Lauf (routes/history/checks.js, docs/lektorat.md
// «Auswertung: Fehler-Heatmap»):
//   - PATCH /history/check/:id/saved stempelt jede NEU gebuchte Annahme mit `at`;
//     schon gebuchte behalten ihren Zeitpunkt, auch über Aus-/Einschalten im
//     Verlauf — sonst verdeckt eine alte Annahme einen neuen Befund (Zählregel
//     lib/lektorat-findings.js). Alte Einträge ohne `at` frieren auf das bisherige
//     `saved_at` ein.
//   - Validierung: Einträge sind Objekte mit String-`original`, `saved` boolesch.
//   - GET /history/check/:id/details hält eine korrupte JSON-Spalte aus.
//   - GET /history/page/:page_id: jüngster Lauf = checked_at, dann id.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const ME = 'autor@test.dev';
const BOOK = 9411;
const NOW = '2026-01-01T00:00:00.000Z';
let PAGE;

const F = (original, korrektur = original + '!') => ({ typ: 'stil', original, korrektur, erklaerung: '' });

function insertCheck({ checkedAt = '2026-02-01T00:00:00.000Z', errors = [], applied = null, saved = 0, savedAt = null } = {}) {
  return db.prepare(`INSERT INTO page_checks (page_id, book_id, user_email, checked_at, error_count, errors_json,
                       saved, saved_at, applied_errors_json)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(PAGE, BOOK, ME, checkedAt, errors.length, JSON.stringify(errors), saved, savedAt,
      applied == null ? null : (typeof applied === 'string' ? applied : JSON.stringify(applied))).lastInsertRowid;
}
const appliedOf = (id) => JSON.parse(db.prepare('SELECT applied_errors_json AS a FROM page_checks WHERE id = ?').get(id).a);

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/history', require('../../routes/history'));
  } });
});
test.after(async () => {
  await srv.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  for (const t of ['page_checks', 'book_access']) db.prepare(`DELETE FROM ${t}`).run();
  ctx.dbSeed._wipeDb?.();
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  ({ pageId: PAGE } = seedBook({ id: BOOK, user: ME, role: 'owner', page: '<p>x</p>', now: NOW }));
});

test('PATCH stempelt neue Annahmen mit at, gebuchte behalten ihren Zeitpunkt', async () => {
  const id = insertCheck({ errors: [F('A'), F('B')] });
  let r = await srv.api('PATCH', `/history/check/${id}/saved`, { saved: true, applied_errors_json: [F('A')] });
  assert.equal(r.status, 200);
  const first = appliedOf(id);
  assert.equal(first.length, 1);
  assert.match(first[0].at || '', /^\d{4}-\d\d-\d\dT/, 'neue Annahme trägt at');

  await new Promise(res => setTimeout(res, 5));
  // Client schickt einen erfundenen Zeitpunkt mit — der Server übernimmt ihn nicht.
  r = await srv.api('PATCH', `/history/check/${id}/saved`, {
    saved: true, applied_errors_json: [{ ...F('A'), at: '2000-01-01T00:00:00.000Z' }, { ...F('B'), at: '2000-01-01T00:00:00.000Z' }],
  });
  assert.equal(r.status, 200);
  const second = appliedOf(id);
  assert.equal(second.find(e => e.original === 'A').at, first[0].at, 'A behält den Zeitpunkt der ersten Buchung');
  const bAt = second.find(e => e.original === 'B').at;
  assert.ok(bAt > first[0].at, 'B ist neu gebucht und bekommt die jetzige Zeit');
});

test('Aus- und Einschalten im Verlauf verschiebt keine Annahme (auch alte ohne at)', async () => {
  // Alter Lauf: Annahme ohne at, gespeichert am 02.02. — vor dem jüngeren Lauf am 03.02.
  const id = insertCheck({ errors: [F('A')], applied: [F('A')], saved: 1, savedAt: '2026-02-02T00:00:00.000Z' });
  let r = await srv.api('PATCH', `/history/check/${id}/saved`, { saved: false });
  assert.equal(r.status, 200);
  r = await srv.api('PATCH', `/history/check/${id}/saved`, { saved: true });
  assert.equal(r.status, 200);
  const list = appliedOf(id);
  assert.equal(list.length, 1);
  assert.equal(list[0].at, '2026-02-02T00:00:00.000Z', 'eingefroren auf das bisherige saved_at');

  // Zählregel: der jüngere Lauf meldet A erneut — weiteres Vorkommen, bleibt offen.
  const { pageFindings } = require('../../lib/lektorat-findings');
  const latest = { id: id + 1000, checked_at: '2026-02-03T00:00:00.000Z', errors_json: JSON.stringify([F('A')]) };
  const row = db.prepare('SELECT id, checked_at, saved_at, applied_errors_json FROM page_checks WHERE id = ?').get(id);
  assert.equal(pageFindings(latest, [row]).open.length, 1);
});

test('Validierung: Eintrag ohne String-original oder nicht-boolesches saved → 400', async () => {
  const id = insertCheck({ errors: [F('A')] });
  for (const body of [
    { saved: true, applied_errors_json: [{ typ: 'stil' }] },
    { saved: true, applied_errors_json: [null] },
    { saved: true, selected_errors_json: [{ original: 42 }] },
    { saved: 'false' },
  ]) {
    const r = await srv.api('PATCH', `/history/check/${id}/saved`, body);
    assert.equal(r.status, 400, JSON.stringify(body));
  }
  assert.equal(db.prepare('SELECT saved FROM page_checks WHERE id = ?').get(id).saved, 0, 'nichts geschrieben');
});

test('details: korrupte JSON-Spalte → leere Liste statt 500', async () => {
  const id = insertCheck({ errors: [F('A')], applied: '{kaputt' });
  const r = await srv.api('GET', `/history/check/${id}/details`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.applied_errors_json, []);
  assert.equal(r.json.errors_json.length, 1);
});

test('Verlauf: bei gleichem checked_at steht der Lauf mit grösserer id vorn', async () => {
  const a = insertCheck({ checkedAt: '2026-02-05T00:00:00.000Z' });
  const b = insertCheck({ checkedAt: '2026-02-05T00:00:00.000Z' });
  const r = await srv.api('GET', `/history/page/${PAGE}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.map(e => e.id), [b, a]);
});
