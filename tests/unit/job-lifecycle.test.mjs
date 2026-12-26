// Lebenszyklus der Job-Queue (routes/jobs/shared/) an den Rändern: Timeout ist kein
// Abbruch, ein Neustart nach «Abbrechen» ist ein eigener Lauf, ein Job endet genau
// einmal, und ein Job ohne Abschluss blockiert nichts.
//
// Lauf: `node --test tests/unit/job-lifecycle.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'module';
import { useTmpDb } from './_helpers/tmp-db.js';

const require = createRequire(import.meta.url);
useTmpDb('job-lifecycle');
require('../../db/migrations');
const { db } = require('../../db/connection');
const appSettings = require('../../lib/app-settings');
require('../../db/app-users').createUser({ email: 'u@x.ch', displayName: 'U' });
const {
  createJob, enqueueJob, completeJob, failJob, cancelJob, findActiveJobId, findOccupyingJobId, throwIfCancelled, jobs,
} = require('../../routes/jobs/shared');
const { jobView, queueItems } = require('../../routes/jobs/shared/serialize');
const { _slotUsage } = require('../../routes/jobs/shared/queue');
const { fetchWithTimeout } = require('../../lib/http-util');
const { requestWithRetry, readJson } = require('../../lib/sync/request');
const embed = require('../../lib/embed');
const rerank = require('../../lib/rerank');

const U = 'u@x.ch';
appSettings.set('jobs.max_concurrent', 5, { updatedBy: 'test@x' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, ms = 2000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await sleep(5);
  }
}
const row = (id) => db.prepare('SELECT status, error FROM job_runs WHERE job_id = ?').get(id);
function gate() {
  let open;
  const p = new Promise((r) => { open = r; });
  return { p, open };
}

// Gegenstelle, die Header schickt und dann beim Body hängen bleibt.
async function withStallingServer(fn) {
  let hits = 0;
  const srv = http.createServer((_q, r) => { hits++; r.writeHead(200, { 'content-type': 'application/json' }); r.write('{"data":['); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try { await fn(`http://127.0.0.1:${srv.address().port}`, () => hits); }
  finally { srv.closeAllConnections(); srv.close(); }
}

// ── Timeout ≠ Abbruch ────────────────────────────────────────────────────────

test('failJob: Netz-Timeout (AbortError mit Code) endet als error, nicht als cancelled', () => {
  const id = createJob('test-timeout', null, U, 'x', null, 't1');
  const e = Object.assign(new Error('timeout after 200 ms'), { name: 'AbortError', code: 'FETCH_TIMEOUT' });
  failJob(id, e);
  assert.equal(jobs.get(id).status, 'error');
  assert.equal(jobs.get(id).error, 'job.error.networkTimeout');
  assert.equal(row(id).status, 'error');
});

test('failJob: AbortError ohne Code und User-Abbruch mit Timeout-Fehler bleiben cancelled', () => {
  const a = createJob('test-timeout', null, U, 'x', null, 't2');
  failJob(a, new DOMException('Aborted', 'AbortError'));
  assert.equal(jobs.get(a).status, 'cancelled');
  const b = createJob('test-timeout', null, U, 'x', null, 't3');
  jobs.get(b).cancelled = true;
  failJob(b, Object.assign(new Error('t'), { name: 'AbortError', code: 'FETCH_TIMEOUT' }));
  assert.equal(jobs.get(b).status, 'cancelled');
});

test('embedBatch: Timeout beim Body-Lesen ist transient und wird wiederholt', () => withStallingServer(async (host, hits) => {
  appSettings.set('embed.enabled', true, { updatedBy: 'test@x' });
  appSettings.set('embed.host', host, { updatedBy: 'test@x' });
  await assert.rejects(embed.embedBatch(['x'], { timeoutMs: 80, retries: 1 }), (e) => {
    assert.notEqual(e.name, 'AbortError');
    assert.equal(e.retriable, true);
    return true;
  });
  assert.equal(hits(), 2);
}));

test('embedBatch: Abbruch durch den Job während des Body-Lesens bleibt ein Abbruch', () => withStallingServer(async (host, hits) => {
  appSettings.set('embed.host', host, { updatedBy: 'test@x' });
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 60);
  await assert.rejects(embed.embedBatch(['x'], { timeoutMs: 5000, retries: 2, signal: ctrl.signal }), { name: 'AbortError' });
  assert.equal(hits(), 1);
}));

test('rerank: Timeout beim Body-Lesen ist kein AbortError', () => withStallingServer(async (host) => {
  await assert.rejects(rerank._post(host, 'm', '', 80, 'q', ['d']), (e) => {
    assert.notEqual(e.name, 'AbortError');
    return e.retriable === true;
  });
}));

test('Sync-Client: Timeout beim Body-Lesen wird <PREFIX>_TIMEOUT', () => withStallingServer(async (host) => {
  const res = await requestWithRetry(() => fetchWithTimeout(host, {}, 80), { prefix: 'HUBSPOT' });
  await assert.rejects(readJson(res, { prefix: 'HUBSPOT' }), (e) => e.code === 'HUBSPOT_TIMEOUT' && e.name !== 'AbortError');
}));

// ── Neustart nach Abbruch ────────────────────────────────────────────────────

test('Neustart während der Abbruch ausläuft: eigener Lauf, der den alten abwartet', async () => {
  const old = gate();
  const a = createJob('test-restart', null, U, 'x', null, 'r1');
  let aRunning = false;
  enqueueJob(a, async () => { aRunning = true; try { await old.p; throwIfCancelled(a); completeJob(a, {}); } catch (e) { failJob(a, e); } finally { aRunning = false; } });
  await waitFor(() => aRunning);
  assert.equal(findActiveJobId('test-restart', 'r1', U), a);
  cancelJob(a, U);
  assert.equal(findActiveJobId('test-restart', 'r1', U), null, 'ein auslaufender Job nimmt keinen neuen Start auf');
  assert.equal(findOccupyingJobId('test-restart', 'r1', U), a, 'als Sperre zählt er noch');

  const b = createJob('test-restart', null, U, 'x', null, 'r1');
  let overlap = null;
  enqueueJob(b, async () => { overlap = aRunning; completeJob(b, { ok: true }); });
  // Freie Slots sind da — der neue Lauf wartet trotzdem auf den alten.
  await sleep(30);
  assert.equal(jobs.get(b).status, 'queued');
  // Ein Job mit anderem Schlüssel kommt daran vorbei.
  const c = createJob('test-restart', null, U, 'x', null, 'r2');
  enqueueJob(c, async () => completeJob(c, {}));
  await waitFor(() => jobs.get(c).status === 'done');

  old.open();
  await waitFor(() => jobs.get(a).status === 'cancelled');
  assert.equal(findActiveJobId('test-restart', 'r1', U) === b || jobs.get(b).status === 'done', true,
    'das Ende des alten Laufs räumt den Dedup-Eintrag des neuen nicht weg');
  await waitFor(() => jobs.get(b).status === 'done');
  assert.equal(overlap, false);
});

// ── «Wird abgebrochen …» ─────────────────────────────────────────────────────

test('auslaufender Job zeigt «Wird abgebrochen …» und ist nicht nochmals abbrechbar', async () => {
  const g = gate();
  const id = createJob('test-cancelling', null, U, 'x', null, 'c1');
  enqueueJob(id, async () => { await g.p; completeJob(id, {}); });
  await waitFor(() => jobs.get(id).status === 'running');
  assert.equal(queueItems(U).find((j) => j.id === id).canCancel, true);
  cancelJob(id, U);
  assert.equal(jobView(jobs.get(id)).statusText, 'job.cancelling');
  const item = queueItems(U).find((j) => j.id === id);
  assert.equal(item.statusText, 'job.cancelling');
  assert.equal(item.canCancel, false);
  g.open();
  await waitFor(() => jobs.get(id).status === 'cancelled');
});

// ── Genau ein Ende ───────────────────────────────────────────────────────────

test('ein beendeter Job wird nicht ein zweites Mal verbucht', () => {
  const id = createJob('test-once', null, U, 'x', null, 'o1');
  completeJob(id, { ok: 1 });
  failJob(id, new Error('Nachlauf'));
  assert.equal(jobs.get(id).status, 'done');
  assert.deepEqual(jobs.get(id).result, { ok: 1 });
  assert.equal(row(id).status, 'done');
  const id2 = createJob('test-once', null, U, 'x', null, 'o2');
  failJob(id2, new Error('kaputt'));
  completeJob(id2, {});
  assert.equal(jobs.get(id2).status, 'error');
});

test('Job ohne Abschluss endet als error und gibt Slot und Dedup frei', async () => {
  const id = createJob('test-no-end', null, U, 'x', null, 'n1');
  enqueueJob(id, async () => {});
  await waitFor(() => jobs.get(id).status === 'error');
  assert.equal(jobs.get(id).error, 'job.error.noResult');
  assert.equal(findActiveJobId('test-no-end', 'n1', U), null);
  await waitFor(() => _slotUsage().shared === 0);
});

// ── Gespeicherte Meldungen sind i18n-Keys ────────────────────────────────────

test('job_runs.error: Abbruch in der Warteschlange und Prozess-Ende als i18n-Key', () => {
  const { cleanupStuckJobRuns } = require('../../db/job-runs');
  const id = createJob('test-i18n', null, U, 'x', null, 'i1');
  cancelJob(id, U);
  assert.equal(row(id).error, 'job.cancelled');
  const id2 = createJob('test-i18n', null, U, 'x', null, 'i2');
  cleanupStuckJobRuns();
  assert.equal(row(id2).error, 'job.error.processDied');
});

test('Migration 420: Klartext-Altzeilen werden i18n-Keys, andere Fehler bleiben', () => {
  const ins = db.prepare("INSERT INTO job_runs (job_id, type, status, error, queued_at) VALUES (?, 'review', 'error', ?, '2026-01-01T00:00:00.000Z')");
  ins.run('m1', 'Abgebrochen');
  ins.run('m2', 'Job-Prozess gestorben (Server-Neustart oder Absturz)');
  ins.run('m3', 'job.error.aiTimeout');
  require('../../db/migrations/0420-job-run-error-keys').up(db);
  assert.deepEqual(['m1', 'm2', 'm3'].map((id) => row(id).error), ['job.cancelled', 'job.error.processDied', 'job.error.aiTimeout']);
});
