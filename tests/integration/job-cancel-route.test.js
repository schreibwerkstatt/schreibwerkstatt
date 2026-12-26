'use strict';
// DELETE /jobs/:id: ein eben fertiger eigener Job ist kein Fehler (der Client meldete sonst
// «Job konnte nicht abgebrochen werden»); ein fremder antwortet wie ein unbekannter.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ME = 'jobcancel-me@test.dev';
const OTHER = 'jobcancel-other@test.dev';
let srv; let shared;

test.before(async () => {
  bootstrap();
  const { db } = require('../../db/schema');
  for (const u of [ME, OTHER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  shared = require('../../routes/jobs/shared');
  srv = await startApp({ user: ME, mount: (app) => app.use('/jobs', shared.sharedRouter) });
});
test.after(() => srv?.close());

test('fertiger eigener Job → 200 mit seinem Status', async () => {
  const id = shared.createJob('test-cancel', null, ME, 'x', null, 'a');
  shared.completeJob(id, { ok: 1 });
  const r = await srv.api('DELETE', `/jobs/${id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, status: 'done' });
  assert.equal(shared.jobs.get(id).status, 'done');
});

test('fremder Job → 404 wie ein unbekannter, läuft weiter', async () => {
  const id = shared.createJob('test-cancel', null, OTHER, 'x', null, 'b');
  const r = await srv.api('DELETE', `/jobs/${id}`);
  assert.equal(r.status, 404);
  assert.equal(r.json.error_code, 'JOB_NOT_FOUND');
  assert.equal(shared.jobs.get(id).status, 'queued');
});
