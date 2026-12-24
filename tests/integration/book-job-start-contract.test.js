'use strict';
// Integration test: HTTP-Vertrag der Job-Starts über startBookJob, deren Fehlercodes
// je Route verschieden sind (Client-Vertrag, docs/clients.md):
//   - plot-consistency: fehlende book_id → 400 BOOK_ID_REQUIRED;
//   - research-link-check / research-crosscheck: fehlende book_id → 400 BOOKID_REQ,
//     ungültige item_id → 400 INVALID_ID (erst nach der Rechteprüfung);
//   - Dedup-Schlüssel: Buch bzw. «Buch|Eintrag» — ein laufender Job gleichen
//     Schlüssels wird mit `existing: true` zurückgegeben, ein anderer Eintrag nicht.
// Ein fremdes Buch scheitert an guardBook, bevor irgendein Code-Check greift.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'autor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

let ctx;
let db;
let srv;
let shared;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  shared = require('../../routes/jobs/shared');
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/plot').plotRouter);
    app.use('/jobs', require('../../routes/jobs/research-link-check').researchLinkCheckRouter);
    app.use('/jobs', require('../../routes/jobs/research-crosscheck').researchCrosscheckRouter);
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = ME;
  for (const t of ['book_access', 'books']) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare(`INSERT INTO app_users (email, global_role, created_at)
              VALUES (?, 'user', ?) ON CONFLICT(email) DO NOTHING`).run(ME, NOW);
});

test('fehlende book_id: Code je Route bleibt wie im Client-Vertrag', async () => {
  const plot = await srv.api('POST', '/jobs/plot-consistency', {});
  assert.equal(plot.status, 400);
  assert.equal(plot.json.error_code, 'BOOK_ID_REQUIRED');
  for (const path of ['/jobs/research-link-check', '/jobs/research-crosscheck']) {
    const r = await srv.api('POST', path, {});
    assert.equal(r.status, 400, path);
    assert.equal(r.json.error_code, 'BOOKID_REQ', path);
  }
});

test('ungültige item_id → 400 INVALID_ID, fremdes Buch scheitert vorher am Guard', async () => {
  const { bookId } = seedBook({ user: ME, role: 'editor' });
  const { bookId: foreign } = seedBook({ user: null });
  for (const path of ['/jobs/research-link-check', '/jobs/research-crosscheck']) {
    const bad = await srv.api('POST', path, { book_id: bookId, item_id: 'x' });
    assert.equal(bad.status, 400, path);
    assert.equal(bad.json.error_code, 'INVALID_ID', path);
    const denied = await srv.api('POST', path, { book_id: foreign, item_id: 'x' });
    assert.ok(denied.status === 403 || denied.status === 404, `${path}: ${denied.status}`);
    assert.notEqual(denied.json.error_code, 'INVALID_ID', path);
  }
});

test('Dedup: laufender Job gleichen Schlüssels wird wiederverwendet', async () => {
  const { bookId } = seedBook({ user: ME, role: 'editor' });
  const plotJob = shared.createJob('plot-consistency', bookId, ME, 'job.label.plotConsistency', {}, String(bookId));
  const plot = await srv.api('POST', '/jobs/plot-consistency', { book_id: bookId });
  assert.deepEqual(plot.json, { jobId: plotJob, existing: true });

  for (const [type, path] of [
    ['research-link-check', '/jobs/research-link-check'],
    ['research-crosscheck', '/jobs/research-crosscheck'],
  ]) {
    const whole = shared.createJob(type, bookId, ME, 'x', null, String(bookId));
    const item = shared.createJob(type, bookId, ME, 'x', null, `${bookId}|7`);
    assert.deepEqual((await srv.api('POST', path, { book_id: bookId })).json, { jobId: whole, existing: true }, path);
    assert.deepEqual((await srv.api('POST', path, { book_id: bookId, item_id: 7 })).json, { jobId: item, existing: true }, path);
    for (const id of [whole, item]) shared.completeJob(id, {});
  }
  shared.completeJob(plotJob, {});
});
