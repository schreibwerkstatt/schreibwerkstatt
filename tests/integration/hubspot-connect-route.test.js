'use strict';
// Route-Test POST /hubspot/:book_id/connect — waehrend ein Sync des Buchs
// laeuft, wird nichts gespeichert (409 HUBSPOT_SYNC_RUNNING): ein laufender
// Import oder Push schriebe nach einem Zielwechsel Links mit Post-IDs des
// alten Blogs. Gegenstueck zu blog-connect-route.test.js (WordPress).

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');
const { makeMock } = require('./_helpers/mock-hubspot');

const OWNER = 'owner@test.dev';
const BOOK = 9412;
const NOW = '2026-01-01T00:00:00.000Z';

let ctx;
let db;
let hubspot;
let srv;
let mock;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  hubspot = require('../../db/hubspot');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/hubspot', require('../../routes/hubspot'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  mock = makeMock();
  db.prepare('DELETE FROM hubspot_connections').run();
  db.prepare('DELETE FROM books').run();
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(OWNER);
  seedBook({ id: BOOK, name: 'Blog', user: OWNER, role: 'owner', buchtyp: 'blog', now: NOW });
  hubspot.upsertConnection({ bookId: BOOK, token: 'pat-alt', blogId: '555', authorId: '111' });
});
test.afterEach(() => { mock.restore(); });

const connect = (body) => srv.api('POST', `/hubspot/${BOOK}/connect`, body);

test('connect: ohne laufenden Sync wird gespeichert', async () => {
  const r = await connect({ token: 'pat-neu', blogId: '556', authorId: '111' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(hubspot.getConnection(BOOK).blogId, '556');
});

test('connect: waehrend ein Sync-Job des Buchs laeuft → 409 HUBSPOT_SYNC_RUNNING, nichts gespeichert', async () => {
  // Job-Typen des Anbieters registrieren (mountSyncJobRoute), wie in der App.
  require('../../routes/jobs/hubspot-sync');
  const { registerJob } = require('./_helpers/blog-fixture');
  const { jobs, runningJobs } = require('../../routes/jobs/shared');
  const jobId = registerJob('hubspot-import', BOOK, { userEmail: OWNER });
  try {
    const r = await connect({ token: 'pat-neu', blogId: '556', authorId: '111' });
    assert.equal(r.status, 409);
    assert.equal(r.json.error_code, 'HUBSPOT_SYNC_RUNNING');
    assert.equal(mock.state.calls.length, 0, 'kein Request an HubSpot');
    assert.equal(hubspot.getConnection(BOOK).blogId, '555');
  } finally {
    jobs.delete(jobId);
    runningJobs.delete(jobId);
  }
});
