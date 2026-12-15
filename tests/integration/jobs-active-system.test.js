'use strict';
// GET /jobs/active für Buch-System-Jobs (embed-index, userEmail null): Suche und
// Buchlandkarte hängen sich an einen laufenden Index-Lauf. Mit der Session-E-Mail
// fände findActiveJobId ihn nie; dafür gilt die Buch-ACL (viewer).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'autor@test.dev';
const STRANGER = 'fremd@test.dev';
const BOOK = 9401;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx, srv;

test.before(async () => {
  ctx = bootstrap();
  const { db } = require('../../db/schema');
  for (const u of [ME, STRANGER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  seedBook({ id: BOOK, name: 'Buch', user: ME, role: 'viewer', now: NOW });
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/shared').sharedRouter);
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

test('embed-index: laufender System-Job wird für Buch-Leser gefunden', async () => {
  const { createJob } = require('../../routes/jobs/shared');
  const jobId = createJob('embed-index', BOOK, null, 'job.label.embedIndex', null, BOOK);
  const r = await srv.api('GET', `/jobs/active?type=embed-index&book_id=${BOOK}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.jobId, jobId);

  const denied = await srv.api('GET', `/jobs/active?type=embed-index&book_id=${BOOK}`, null, { as: STRANGER });
  assert.equal(denied.status, 403);
});
