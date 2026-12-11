'use strict';
// Integration: semantisches Feedback über die echte Route, inkl. Buch-ACL,
// Idempotenz, Löschen und Lernstand. Kein Embedding-Endpunkt nötig.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const ME = 'semantic-learning@test.dev';
const OTHER = 'semantic-other@test.dev';
const BOOK = 883101;
let ctx, db, server, baseUrl, learningDb, shared;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const { grantAccess } = require('../../db/book-access');
  for (const u of [ME, OTHER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  db.prepare('INSERT INTO books (book_id, name, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'Lernbuch', ME, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  grantAccess(BOOK, ME, 'owner', ME);
  learningDb = require('../../db/semantic-learning');
  shared = require('../../lib/semantic-learning/shared');
  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: req.headers['x-test-user'] || ME } }; next(); });
  app.use('/semantic-learning', require('../../routes/semantic-learning'));
  await new Promise(resolve => { server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); });
});
test.after(() => {
  require('../../routes/jobs/semantic-learning')._clearSemanticLearningTimers();
  if (server) server.close();
  ctx.cleanup();
});

async function call(method, path, body, user = ME) {
  const r = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'x-test-user': user, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

function meta() {
  return shared.makeMetadata('search', {
    queryText: 'Frage', targetText: 'Antwort', features: { cos: 0.6, baseScore: 0.6 },
  });
}

test('Feedback: PUT ist idempotent, Status zählt, DELETE löscht', async () => {
  const feedback = meta();
  let r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: -1 });
  assert.equal(r.status, 200);
  const key = shared.currentModelKey();
  let rows = learningDb.listTrainingRows(ME, 'search', key);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, -1);

  r = await call('GET', '/semantic-learning/status');
  assert.equal(r.status, 200);
  const task = r.json.tasks.find(t => t.task === 'search');
  assert.equal(task.labels, 1);
  assert.equal(task.negatives, 1);
  assert.equal(task.active, false);

  r = await call('DELETE', '/semantic-learning', { book_id: BOOK, feedback });
  assert.equal(r.status, 200);
  rows = learningDb.listTrainingRows(ME, 'search', key);
  assert.equal(rows.length, 0);
});

test('Feedback: Validierung und fremdes Buch werden abgelehnt', async () => {
  const feedback = meta();
  let r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback: { ...feedback, task: 'unknown' }, label: 1 });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_FEEDBACK');
  r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: 0 });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_LABEL');
  r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: 1 }, OTHER);
  assert.equal(r.status, 403);
});

test('Trainings-Job: ausreichend Labels erzeugen und aktivieren ein Konto-Modell', async () => {
  const modelKey = shared.currentModelKey();
  for (let id = 0; id < 30; id++) {
    const positive = id % 2 === 0;
    const feedback = shared.makeMetadata('search', {
      queryText: `Frage ${id}`, targetText: `Antwort ${id}`,
      features: {
        baseScore: (id % 7) / 10, cos: positive ? 0.7 : 0.2,
        rerank: positive ? 0.8 + (id % 3) * 0.03 : 0.1 + (id % 3) * 0.03,
      },
    });
    learningDb.recordFeedback({
      userEmail: ME, bookId: BOOK, task: 'search', modelKey,
      queryHash: feedback.queryHash, targetHash: feedback.targetHash,
      label: positive ? 1 : -1, features: feedback.features,
    });
  }
  const runner = require('../../routes/jobs/semantic-learning');
  const jobId = ctx.shared.createJob('semantic-learning', BOOK, ME, 'job.label.semanticLearning', null, modelKey);
  ctx.shared.enqueueJob(jobId, () => runner.runSemanticLearningJob(jobId, BOOK, ME, modelKey));
  const done = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(done.status, 'done', done.error || '');
  const task = done.result.tasks.find(t => t.task === 'search');
  assert.equal(task.active, true);
  assert.equal(learningDb.getModel(ME, 'search', modelKey, { activeOnly: true }) != null, true);
});

test('Scheduler plant nach einem aktiven Lauf den nötigen Folgelauf ein', async () => {
  const runner = require('../../routes/jobs/semantic-learning');
  const modelKey = shared.currentModelKey();
  const before = new Set(ctx.shared.jobs.keys());
  const blocker = ctx.shared.createJob('semantic-learning', BOOK, ME, 'job.label.semanticLearning', null, modelKey);
  try {
    runner.scheduleSemanticLearning(ME, modelKey, BOOK, 15);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(ctx.shared.findActiveJobId('semantic-learning', modelKey, ME), blocker);
    ctx.shared.completeJob(blocker, { ok: true });
    let follow = null;
    for (let i = 0; i < 80 && !follow; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      follow = [...ctx.shared.jobs.values()].find(j => !before.has(j.id) && j.id !== blocker
        && j.type === 'semantic-learning' && j.userEmail === ME && j.dedupId === modelKey);
    }
    assert.ok(follow, 'nach Abschluss des Blockers entsteht ein neuer Trainingslauf');
    const done = await waitForJob(ctx.shared, follow.id, { timeoutMs: 10000 });
    assert.equal(done.status, 'done', done.error || '');
  } finally {
    runner._clearSemanticLearningTimers();
    if (['queued', 'running'].includes(ctx.shared.jobs.get(blocker)?.status)) ctx.shared.completeJob(blocker, { ok: true });
  }
});

test('Feedback mit beliebigem Modellschlüssel wird ohne Job und Modellzeile abgelehnt', async () => {
  const feedback = { ...meta(), modelKey: 'a'.repeat(32) };
  const beforeJobs = ctx.shared.jobs.size;
  const r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: 1 });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_FEEDBACK');
  assert.equal(ctx.shared.jobs.size, beforeJobs);
  assert.equal(learningDb.getModel(ME, 'search', feedback.modelKey), null);
});
