'use strict';
// Integration: semantisches Feedback über die echte Route, inkl. Buch-ACL,
// Idempotenz, Löschen und Lernstand. Kein Embedding-Endpunkt nötig.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { bootstrap, waitForJob } = require('./_helpers/setup');

const ME = 'semantic-learning@test.dev';
const OTHER = 'semantic-other@test.dev';
const ADMIN = 'semantic-admin@test.dev';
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
  db.prepare(`INSERT OR IGNORE INTO app_users (email, display_name, global_role, status) VALUES (?, 'Admin', 'admin', 'active')`).run(ADMIN);
  db.prepare(`UPDATE app_users SET display_name = 'Ich', status = 'active' WHERE email = ?`).run(ME);
  learningDb = require('../../db/semantic-learning');
  shared = require('../../lib/semantic-learning/shared');
  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: req.headers['x-test-user'] || ME } }; next(); });
  app.use('/semantic-learning', require('../../routes/semantic-learning'));
  app.use('/admin/semantic-learning', require('../../routes/admin-semantic-learning'));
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

test('Admin-Status: zeigt jedes Konto mit Bewertungen, nicht den Admin selbst; nur für Admins', async () => {
  const feedback = shared.makeMetadata('search', {
    queryText: 'Admin-Frage', targetText: 'Admin-Antwort', features: { cos: 0.7, baseScore: 0.7 },
  });
  let r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback, label: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  try {
    // Eigener Status des Admin-Logins bleibt leer: gelernt wird pro Konto.
    r = await call('GET', '/semantic-learning/status', null, ADMIN);
    assert.equal(r.json.tasks.find(t => t.task === 'search').labels, 0);

    r = await call('GET', '/admin/semantic-learning/status', null, ADMIN);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.modelKey, shared.currentModelKey());
    const acc = r.json.accounts.find(a => a.email === ME);
    assert.ok(acc, 'bewertendes Konto fehlt');
    assert.equal(acc.displayName, 'Ich');
    assert.deepEqual(acc.tasks.map(t => t.task), shared.TASKS);
    const search = acc.tasks.find(t => t.task === 'search');
    assert.equal(search.labels, 1);
    assert.equal(search.positives, 1);
    assert.equal(acc.tasks.find(t => t.task === 'beat').labels, 0);
    assert.equal(r.json.accounts.some(a => a.email === ADMIN), false);

    r = await call('GET', '/admin/semantic-learning/status', null, ME);
    assert.equal(r.status, 403);
    assert.equal(r.json.error_code, 'ADMIN_REQUIRED');
  } finally {
    await call('DELETE', '/semantic-learning', { book_id: BOOK, feedback });
  }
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

// Die Antwort einer Bewertung nennt den Lernstand der Aufgabe: ohne aktives
// Modell sieht der User sonst nicht, warum seine Daumen (noch) nichts bewirken.
test('Feedback-Antwort trägt den Lernstand: Labels, Anfragen, Schwellen', async () => {
  const task = 'motif';
  const metas = [0, 1, 2].map(i => shared.makeMetadata(task, {
    queryText: `Motiv ${i % 2}`, targetText: `Stelle ${i}`, features: { cos: 0.6, baseScore: 0.6 },
  }));
  let r;
  for (const m of metas) r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback: m, label: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.progress, { task, active: false, labels: 3, queries: 2, minLabels: 20, minQueries: 8 });
  r = await call('DELETE', '/semantic-learning', { book_id: BOOK, feedback: metas[2] });
  assert.equal(r.json.progress.labels, 2);
  assert.equal(r.json.progress.queries, 2);
  for (const m of metas) await call('DELETE', '/semantic-learning', { book_id: BOOK, feedback: m });
});

// 👍 auf eine vom Lernmodell ausgeblendete Beat-/Motiv-Fundstelle macht sie
// sofort zum Beleg (hidden = 0) — nicht erst im nächsten Lauf. Doku:
// docs/semantic-learning.md#ausgeblendete-fundstellen
test('👍 auf ausgeblendete Fundstelle blendet sie sofort ein, 👎 nicht', async () => {
  const plot = require('../../db/plot');
  const motifs = require('../../db/motifs');
  const ch = db.prepare(`INSERT INTO chapters (book_id, chapter_name, updated_at) VALUES (?, 'K', '2026-01-01T00:00:00.000Z')`)
    .run(BOOK).lastInsertRowid;
  const page = db.prepare(`INSERT INTO pages (book_id, chapter_id, page_name, body_html, updated_at)
    VALUES (?, ?, 'S', '<p>x</p>', '2026-01-01T00:00:00.000Z')`).run(BOOK, ch).lastInsertRowid;
  const page2 = db.prepare(`INSERT INTO pages (book_id, chapter_id, page_name, body_html, updated_at)
    VALUES (?, ?, 'S2', '<p>y</p>', '2026-01-01T00:00:00.000Z')`).run(BOOK, ch).lastInsertRowid;

  const act = plot.createAct(BOOK, ME, { name: 'A' });
  const beat = plot.createBeat(BOOK, act.id, ME, { titel: 'Beat' });
  const beatMeta = shared.makeMetadata('beat', { queryText: 'Beat', targetText: 'Stelle', features: { cos: 0.6, baseScore: 0.6 } });
  const beatOther = shared.makeMetadata('beat', { queryText: 'Beat', targetText: 'Andere', features: { cos: 0.5, baseScore: 0.5 } });
  plot.replaceBeatOccurrences(beat.id, BOOK, [
    { kind: 'page', pageId: page, score: 0.6, snippet: 'Stelle', source: 'semantic', learning: beatMeta, hidden: true },
    { kind: 'page', pageId: page2, score: 0.5, snippet: 'Andere', source: 'semantic', learning: beatOther, hidden: true },
  ]);
  let r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback: beatOther, label: -1 });
  assert.equal(r.status, 200);
  assert.equal(r.json.unhidden, 0, '👎 ändert nichts');
  r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback: beatMeta, label: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.json.unhidden, 1);
  const e = plot.beatOccurrenceEntry(beat.id, { includeHidden: true });
  assert.equal(e.count, 1, 'jetzt Beleg');
  assert.deepEqual(e.top.map(o => o.page_id), [page]);
  assert.equal(e.hiddenCount, 1, 'die andere bleibt ausgeblendet');

  const m = motifs.createMotif(BOOK, ME, { name: 'Spiegel' });
  const motifMeta = shared.makeMetadata('motif', { queryText: 'Spiegel', targetText: 'Stelle', features: { cos: 0.6, baseScore: 0.6 } });
  motifs.replaceOccurrences(m.id, BOOK, [
    { kind: 'page', pageId: page, score: 0.6, snippet: 'Stelle', source: 'semantic', learning: motifMeta, hidden: true },
  ]);
  r = await call('PUT', '/semantic-learning', { book_id: BOOK, feedback: motifMeta, label: 1 });
  assert.equal(r.json.unhidden, 1);
  assert.deepEqual(motifs.listOccurrences(m.id, 0, ME).map(o => o.page_id), [page]);
});
