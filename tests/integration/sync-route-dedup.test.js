'use strict';
// Integration: Dedup der Push-Route beider Blog-Syncs (routes/jobs/sync/routes.js).
// Zwei Planungen derselben Abschnitte auf verschiedene Termine sind zwei Aufträge.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'sync-dedup@test.dev';
const BOOK = 9771;
let srv;
let release;

test.before(async () => {
  bootstrap();
  require('../../db/schema').db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  seedBook({ id: BOOK, name: 'Blog', user: ME, owner: ME, now: '2026-01-01T00:00:00.000Z' });
  const express = require('express');
  const { mountSyncJobRoute } = require('../../routes/jobs/sync/routes');
  const { completeJob } = require('../../routes/jobs/shared');
  const router = express.Router();
  const gate = new Promise(r => { release = r; });
  mountSyncJobRoute(router, { key: 'dedup-test', prefix: 'DEDUP', requireBook() {} }, {
    type: 'dedup-push', label: 'job.label.hubspotPushCount', withPages: true,
    run: async (jobId) => { await gate; completeJob(jobId, {}); },
  });
  srv = await startApp({ user: ME, mount: (app) => { app.use('/jobs', router); } });
});
test.after(() => { release(); return srv.close(); });

const plan = async (at) => (await srv.api('POST', '/jobs/dedup-push', { book_id: BOOK, page_ids: [1], publish_at: at })).json;

test('anderer Termin = eigener Job, gleicher Termin = laufender Job', async () => {
  const t1 = new Date(Date.now() + 86400_000).toISOString();
  const t2 = new Date(Date.now() + 2 * 86400_000).toISOString();
  const a = await plan(t1);
  assert.ok(a.jobId, JSON.stringify(a));
  assert.equal((await plan(t1)).jobId, a.jobId);
  const b = await plan(t2);
  assert.notEqual(b.jobId, a.jobId, 'der neue Termin darf nicht still verfallen');
});
