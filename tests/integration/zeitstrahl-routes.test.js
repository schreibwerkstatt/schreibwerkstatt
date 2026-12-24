'use strict';
// Integration: Zeitstrahl-Routen (routes/figures/zeitstrahl.js).
//   * GET liefert Altersangaben als geschätztes Jahr (Geburtsjahr der Figur + Alter)
//     und die Chronologie in zwei Lesarten (sicher / inkl. geschätzter).
//   * POST …/reset verwirft eine Bearbeitung, DELETE löscht ein bearbeitetes
//     Ereignis; KI-Zeilen → 409 EVENT_NOT_MANUAL; ACL editor.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ME = 'zs-autor@test.dev';
const VIEWER = 'zs-viewer@test.dev';
const BOOK = 9601;
const CH = 96011;
const NOW = '2026-01-01T00:00:00.000Z';

let db; let server; let baseUrl;

async function call(method, path, body, user = ME) {
  const r = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-test-user': user },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  const { grantAccess } = require('../../db/book-access');
  for (const u of [ME, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Buch', NOW, NOW, ME);
  grantAccess(BOOK, ME, 'owner', ME);
  grantAccess(BOOK, VIEWER, 'viewer', ME);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)')
    .run(CH, BOOK, 'Kapitel 1', NOW);
  db.prepare(`INSERT INTO figures (book_id, user_email, fig_id, name, geburtstag, updated_at)
              VALUES (?, ?, 'fig_s', 'Sandra Keller', '1986', ?)`).run(BOOK, ME, NOW);
  db.prepare('INSERT OR REPLACE INTO book_settings (book_id, zeitlinie_real, updated_at) VALUES (?, 1, ?)').run(BOOK, NOW);

  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: req.headers['x-test-user'] || ME } }; next(); });
  app.use('/figures', require('../../routes/figures'));
  await new Promise((resolve) => {
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });

  const { saveZeitstrahlEvents } = require('../../db/zeitstrahl');
  saveZeitstrahlEvents(BOOK, ME, [
    { datum_label: '1990', ereignis: 'Umzug', kapitel: ['Kapitel 1'], figuren: ['Sandra Keller'] },
    { datum_label: 'ca. 1980', datum_unsicher: true, ereignis: 'Früher', kapitel: ['Kapitel 1'] },
    { datum_label: 'mit 13', ereignis: 'Erster Kuss', figuren: ['Sandra Keller'] },
  ], { 'Kapitel 1': CH });
});

test.after(() => server?.close());

test('GET: Altersangabe → geschätztes Jahr, markiert', async () => {
  const r = await call('GET', `/figures/zeitstrahl/${BOOK}`);
  assert.equal(r.status, 200);
  const kuss = r.body.ereignisse.find(e => e.ereignis === 'Erster Kuss');
  assert.equal(kuss.datum_year, 1999);
  assert.equal(kuss.datum_unsicher, true);
  assert.equal(kuss.datum_aus_alter, true);
  assert.equal(kuss.datum_label, 'mit 13');
  assert.ok(!('rowId' in kuss.figuren[0]), 'interne Figuren-ID bleibt aus der Antwort');
});

test('GET: Chronologie sicher und inkl. geschätzter', async () => {
  const { body } = await call('GET', `/figures/zeitstrahl/${BOOK}`);
  assert.equal(body.chronology.minYear, 1990);
  assert.equal(body.chronologyEstimated.minYear, 1980);
  assert.equal(body.chronologyEstimated.maxYear, 1999);
});

test('Reset/Delete: KI-Zeile 409, bearbeitete Zeile ok, Viewer 403', async () => {
  const { body } = await call('GET', `/figures/zeitstrahl/${BOOK}`);
  const umzug = body.ereignisse.find(e => e.ereignis === 'Umzug');
  assert.equal((await call('POST', `/figures/zeitstrahl/${BOOK}/${umzug.id}/reset`)).body.error_code, 'EVENT_NOT_MANUAL');
  assert.equal((await call('DELETE', `/figures/zeitstrahl/${BOOK}/${umzug.id}`)).status, 409);

  assert.equal((await call('PATCH', `/figures/zeitstrahl/${BOOK}/${umzug.id}`, { fields: { bedeutung: 'Neu' } })).status, 200);
  assert.equal((await call('POST', `/figures/zeitstrahl/${BOOK}/${umzug.id}/reset`, null, VIEWER)).status, 403);
  assert.equal((await call('POST', `/figures/zeitstrahl/${BOOK}/${umzug.id}/reset`)).status, 200);
  let after = (await call('GET', `/figures/zeitstrahl/${BOOK}`)).body.ereignisse.find(e => e.id === umzug.id);
  assert.equal(after.manually_edited, false);

  await call('PATCH', `/figures/zeitstrahl/${BOOK}/${umzug.id}`, { fields: { bedeutung: 'Nochmal' } });
  assert.equal((await call('DELETE', `/figures/zeitstrahl/${BOOK}/${umzug.id}`)).status, 200);
  after = (await call('GET', `/figures/zeitstrahl/${BOOK}`)).body.ereignisse.find(e => e.id === umzug.id);
  assert.equal(after, undefined);
  assert.equal((await call('DELETE', `/figures/zeitstrahl/${BOOK}/${umzug.id}`)).status, 404);
});
