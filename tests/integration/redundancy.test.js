'use strict';
// Integration: Redundanz-Radar (routes/jobs/redundancy.js + routes/redundancy.js).
//
// Was die Unit-Tests nicht sehen: dass der Job seine Seiten über den Content-Store
// bezieht (Chunks einer in ein anderes Buch verschobenen Seite fallen weg, obwohl
// sie noch die alte book_id tragen), dass „Nachbarseiten ausblenden" an der
// Buchreihenfolge hängt, dass ignorierte Paare schon im Scan herausfallen und
// dass das Ergebnis über GET /redundancy/:book_id wieder abrufbar ist.
// Kein Embedding-Endpunkt: die Vektoren werden von Hand gesetzt.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ME = 'red-autor@test.dev';
const VIEWER = 'red-viewer@test.dev';
const BOOK = 9401;
const OTHER_BOOK = 9402;
const NOW = '2026-01-01T00:00:00.000Z';
const MODEL = 'test-embed';
const DIM = 3;
const SAME = Float32Array.from([1, 0, 0]);
const ORTHO = Float32Array.from([0, 1, 0]);
const TEXT = 'Ein ausreichend langer Absatz, der über der Mindestlänge des Radars liegt.';

// Seiten in Lesereihenfolge P1..P4 (ein Kapitel), P5 liegt inzwischen im anderen
// Buch, ihre Chunks tragen aber noch BOOK.
const P = { p1: 940101, p2: 940102, p3: 940103, p4: 940104, p5: 940201 };

let ctx; let db; let srv; let job;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const appSettings = require('../../lib/app-settings');
  appSettings.set('embed.enabled', true);
  appSettings.set('embed.host', 'http://embed.invalid');
  appSettings.set('embed.model', MODEL);
  appSettings.set('embed.dim', DIM);

  for (const u of [ME, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  const k1 = seedBook({ id: BOOK, name: 'Buch', user: ME, role: 'owner', owner: ME, chapter: true, chapterName: 'K1', now: NOW }).chapterId;
  const k2 = seedBook({ id: OTHER_BOOK, name: 'Anderes Buch', user: ME, role: 'owner', owner: ME, chapter: true, chapterName: 'K2', now: NOW }).chapterId;
  require('../../db/book-access').grantAccess(BOOK, VIEWER, 'viewer', ME);

  const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
                              VALUES (?, ?, ?, ?, ?, ?, '<p>x</p>')`);
  insPage.run(P.p1, BOOK, 'P1', k1, 0, NOW);
  insPage.run(P.p2, BOOK, 'P2', k1, 1, NOW);
  insPage.run(P.p3, BOOK, 'P3', k1, 2, NOW);
  insPage.run(P.p4, BOOK, 'P4', k1, 3, NOW);
  insPage.run(P.p5, OTHER_BOOK, 'P5', k2, 0, NOW);

  const sc = require('../../db/semantic-chunks');
  const row = (vector) => [{ chunk_ix: 0, content_hash: 'h', vector, text: TEXT }];
  sc.replaceEntity('page', P.p1, BOOK, MODEL, DIM, row(SAME));
  sc.replaceEntity('page', P.p2, BOOK, MODEL, DIM, row(SAME));
  sc.replaceEntity('page', P.p3, BOOK, MODEL, DIM, row(ORTHO));
  sc.replaceEntity('page', P.p4, BOOK, MODEL, DIM, row(SAME));
  sc.replaceEntity('page', P.p5, BOOK, MODEL, DIM, row(SAME)); // verschoben, Chunk noch unter BOOK
  sc.markIndexed(BOOK, MODEL);

  job = require('../../routes/jobs/redundancy');

  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/redundancy', require('../../routes/redundancy'));
  } });
});
test.after(async () => { if (srv) await srv.close(); ctx.cleanup(); });

async function runScan(opts) {
  const jobId = ctx.shared.createJob('redundancy', BOOK, ME, 'job.label.redundancy');
  ctx.shared.enqueueJob(jobId, () => job.runRedundancyJob(jobId, BOOK, { threshold: 0.9, skipAdjacent: true, ...opts }, ME));
  const done = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(done.status, 'done', done.error || '');
  return done.result;
}
const keys = (result) => result.pairs.map(p => `${p.a_id}:${p.b_id}`).sort();

test('verschobene Seite fällt weg, Nachbarseiten werden ausgeblendet', async () => {
  const result = await runScan({ skipAdjacent: true });
  assert.deepEqual(keys(result), [`${P.p1}:${P.p4}`, `${P.p2}:${P.p4}`]);
  assert.equal(result.comparedChunks, 4, 'P5 nimmt nicht am Vergleich teil');
  assert.equal(result.skipAdjacent, true);
  assert.ok(result.indexedAt, 'Index-Stand im Ergebnis');
  assert.equal(result.pairs[0].a_text, TEXT);
});

test('ohne Nachbar-Filter erscheint das direkt benachbarte Paar', async () => {
  const result = await runScan({ skipAdjacent: false });
  assert.ok(keys(result).includes(`${P.p1}:${P.p2}`));
  assert.ok(!keys(result).some(k => k.includes(String(P.p5))));
});

test('GET liefert den letzten Lauf; ignoriertes Paar fehlt im nächsten Scan', async () => {
  await runScan({ skipAdjacent: true });
  const last = await srv.api('GET', `/redundancy/${BOOK}`);
  assert.equal(last.status, 200);
  assert.equal(last.json.result.threshold, 0.9);
  assert.equal(last.json.dismissedCount, 0);

  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, { kind: 'page', a_id: P.p4, b_id: P.p1 });
  assert.equal(dis.status, 200);
  assert.equal(dis.json.dismissedCount, 1);
  const result = await runScan({ skipAdjacent: true });
  assert.deepEqual(keys(result), [`${P.p2}:${P.p4}`]);

  const undo = await srv.api('DELETE', `/redundancy/${BOOK}/dismissals/page/${P.p1}/${P.p4}`);
  assert.equal(undo.json.dismissedCount, 0);
  assert.deepEqual(keys(await runScan({ skipAdjacent: true })), [`${P.p1}:${P.p4}`, `${P.p2}:${P.p4}`]);
});

test('Ignorieren speichert Negativlabel; Reset löscht nur Dismissal-Labels', async () => {
  const scan = await runScan({ skipAdjacent: true });
  const pair = scan.pairs[0];
  const positive = scan.pairs[1];
  assert.equal(pair.feedback.task, 'redundancy');
  const learningDb = require('../../db/semantic-learning');
  const shared = require('../../lib/semantic-learning/shared');
  learningDb.recordFeedback({
    userEmail: ME, bookId: BOOK, task: 'redundancy', modelKey: positive.feedback.modelKey,
    queryHash: positive.feedback.queryHash, targetHash: positive.feedback.targetHash,
    label: 1, origin: 'merge', features: positive.feedback.features,
  });
  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, {
    kind: 'page', a_id: pair.a_id, b_id: pair.b_id, feedback: pair.feedback,
  });
  assert.equal(dis.status, 200, JSON.stringify(dis.json));
  let rows = learningDb.listTrainingRows(ME, 'redundancy', shared.currentModelKey());
  assert.equal(rows.filter(r => r.label === -1).length, 1);
  assert.equal(rows.filter(r => r.label === 1).length, 1);

  const reset = await srv.api('DELETE', `/redundancy/${BOOK}/dismissals`);
  assert.equal(reset.status, 200);
  rows = learningDb.listTrainingRows(ME, 'redundancy', shared.currentModelKey());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, 1, 'positive Merge-/Bestätigungslabels bleiben erhalten');
});

test('Einzel-Rücknahme ohne Feedback-Body entfernt das Dismissal-Negativlabel', async () => {
  const scan = await runScan({ skipAdjacent: true });
  const pair = scan.pairs[0];
  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, {
    kind: 'page', a_id: pair.a_id, b_id: pair.b_id, feedback: pair.feedback,
  });
  assert.equal(dis.status, 200, JSON.stringify(dis.json));
  const labels = () => db.prepare(`SELECT label, origin FROM semantic_feedback
    WHERE user_email = ? AND book_id = ? AND task = 'redundancy' AND target_hash = ?`)
    .all(ME, BOOK, pair.feedback.targetHash);
  assert.deepEqual(labels().map(r => r.label), [-1]);
  const undo = await srv.api('DELETE', `/redundancy/${BOOK}/dismissals/page/${pair.a_id}/${pair.b_id}`);
  assert.equal(undo.status, 200, JSON.stringify(undo.json));
  assert.deepEqual(labels(), []);
});

test('Ignorieren überschreibt kein bewusstes 👎; «wieder anzeigen» behält es', async () => {
  const scan = await runScan({ skipAdjacent: true });
  const pair = scan.pairs[0];
  const learningDb = require('../../db/semantic-learning');
  learningDb.recordFeedback({
    userEmail: ME, bookId: BOOK, task: 'redundancy', modelKey: pair.feedback.modelKey,
    queryHash: pair.feedback.queryHash, targetHash: pair.feedback.targetHash,
    label: -1, origin: 'explicit', features: pair.feedback.features,
  });
  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, {
    kind: 'page', a_id: pair.a_id, b_id: pair.b_id, feedback: pair.feedback,
  });
  assert.equal(dis.status, 200, JSON.stringify(dis.json));
  const rows = () => db.prepare(`SELECT label, origin FROM semantic_feedback
    WHERE user_email = ? AND book_id = ? AND task = 'redundancy' AND target_hash = ?`)
    .all(ME, BOOK, pair.feedback.targetHash);
  assert.deepEqual(rows(), [{ label: -1, origin: 'explicit' }]);
  await srv.api('DELETE', `/redundancy/${BOOK}/dismissals`);
  assert.deepEqual(rows(), [{ label: -1, origin: 'explicit' }], 'bewusste Bewertung bleibt im Training');
  learningDb.clearFeedbackForBookTask(ME, BOOK, 'redundancy');
});

test('Altlauf ohne Metadaten: GET und Backfill vergeben dieselbe Paar-Identität', async () => {
  const redundancyDb = require('../../db/redundancy');
  const learning = require('../../routes/jobs/semantic-learning');
  const shared = require('../../lib/semantic-learning/shared');
  const scan = await runScan({ skipAdjacent: true });
  const legacy = { ...scan, pairs: scan.pairs.map(({ feedback, learningScore, learningAccepted, ...p }) => p), hiddenPairs: [] };
  redundancyDb.saveRun(BOOK, ME, 0.9, legacy);
  const got = await srv.api('GET', `/redundancy/${BOOK}`);
  const pair = got.json.result.pairs[0];
  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, {
    kind: 'page', a_id: pair.a_id, b_id: pair.b_id, feedback: pair.feedback,
  });
  assert.equal(dis.status, 200, JSON.stringify(dis.json));
  await learning._backfillRedundancyDismissals(BOOK, ME, shared.currentModelKey());
  const n = db.prepare(`SELECT COUNT(*) AS n FROM semantic_feedback
    WHERE user_email = ? AND book_id = ? AND task = 'redundancy' AND label = -1`).get(ME, BOOK).n;
  assert.equal(n, 1, 'ein ignoriertes Paar = ein Negativlabel');
  await srv.api('DELETE', `/redundancy/${BOOK}/dismissals`);
});

test('Backfill übernimmt keine Scan-Metadaten einer anderen Modellversion', async () => {
  const redundancyDb = require('../../db/redundancy');
  const learning = require('../../routes/jobs/semantic-learning');
  const shared = require('../../lib/semantic-learning/shared');
  const scan = await runScan({ skipAdjacent: true });
  const foreign = '0'.repeat(32);
  const old = { ...scan, pairs: scan.pairs.map(p => ({ ...p, feedback: { ...p.feedback, modelKey: foreign } })) };
  redundancyDb.saveRun(BOOK, ME, 0.9, old);
  const pair = old.pairs[0];
  assert.ok(redundancyDb.addDismissal(BOOK, ME, 'page', pair.a_id, pair.b_id));
  const imported = await learning._backfillRedundancyDismissals(BOOK, ME, shared.currentModelKey());
  assert.equal(imported, 0);
  redundancyDb.clearDismissals(BOOK, ME);
});

test('Paar mit Seite aus fremdem Buch → 400; Viewer → 403', async () => {
  const bad = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, { kind: 'page', a_id: P.p1, b_id: P.p5 });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error_code, 'INVALID_PAIR');
  const viewer = await srv.api('GET', `/redundancy/${BOOK}`, null, { as: VIEWER });
  assert.equal(viewer.status, 403);
});

const waitNightly = async () => {
  const id = ctx.shared.findActiveJobId('redundancy', BOOK, ME);
  assert.ok(id, 'Nacht-Lauf eingereiht');
  const done = await waitForJob(ctx.shared, id, { timeoutMs: 10000 });
  assert.equal(done.status, 'done', done.error || '');
  assert.equal(done.result._scan, undefined, 'Pool geht nicht an den Poller');
  return require('../../db/redundancy').getLastRun(BOOK, ME);
};
// Index-Inhalt eines Abschnitts ändern, wie es der Nacht-Reindex täte.
function reindexPage(pageId, vector, text, stamp) {
  const sc = require('../../db/semantic-chunks');
  sc.replaceEntity('page', pageId, BOOK, MODEL, DIM, [{ chunk_ix: 0, content_hash: text, vector, text }]);
  sc.markIndexed(BOOK, MODEL);
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run(stamp, pageId);
}

test('Nacht-Lauf: Schwelle «locker»; unverändert → kein Lauf; geänderter Abschnitt → inkrementell wie voll; ohne Lauf → Erstlauf', async () => {
  await runScan({ skipAdjacent: true });
  assert.equal((await job.scanAllBooks()).enqueued, 1, 'Lauf mit anderer Schwelle gilt als veraltet');
  const refloored = await waitNightly();
  assert.equal(refloored.threshold, 0.76, 'Schwelle des Bands «locker»');
  assert.equal(refloored.mode, 'full', 'andere Schwelle → voll');
  assert.equal(refloored.skipAdjacent, true, 'Nachbar-Schalter des letzten Laufs bleibt');

  const first = await job.scanAllBooks();
  assert.equal(first.enqueued, 0, 'nichts geändert seit dem letzten Lauf');
  assert.ok(first.unchanged >= 1);
  assert.ok(first.skipped >= 1, 'anderes Buch ohne vollständigen Index');

  try {
    reindexPage(P.p3, SAME, TEXT + ' Jetzt gleich wie die anderen.', '2026-06-01T00:00:00.000Z');
    assert.equal((await job.scanAllBooks()).enqueued, 1);
    const inc = await waitNightly();
    assert.equal(inc.mode, 'incremental');
    assert.ok(keys(inc).includes(`${P.p1}:${P.p3}`), 'neues Paar mit dem geänderten Abschnitt');
    const full = await runScan({ threshold: 0.76, skipAdjacent: true });
    assert.equal(full.mode, 'full');
    assert.deepEqual(keys(inc), keys(full), 'inkrementell == voll');
    assert.deepEqual(inc.pairs.map(p => p.score), full.pairs.map(p => p.score));
  } finally {
    reindexPage(P.p3, ORTHO, TEXT, '2026-06-02T00:00:00.000Z');
  }

  db.prepare('DELETE FROM redundancy_runs WHERE book_id = ?').run(BOOK);
  assert.equal((await job.scanAllBooks()).enqueued, 1);
  const initial = await waitNightly();
  assert.equal(initial.threshold, 0.76, 'Erstlauf mit dem Band «locker»');
  assert.equal(initial.mode, 'full');
});

test('Nacht-Lauf: zurückgenommenes Ignorieren → voll (das Paar steht nicht im Pool)', async () => {
  const redundancyDb = require('../../db/redundancy');
  const scan = await runScan({ threshold: 0.76, skipAdjacent: true });
  const pair = scan.pairs[0];
  assert.ok(redundancyDb.addDismissal(BOOK, ME, 'page', pair.a_id, pair.b_id));
  const withDismissal = await runScan({ threshold: 0.76, skipAdjacent: true });
  assert.ok(!keys(withDismissal).includes(`${pair.a_id}:${pair.b_id}`));
  redundancyDb.clearDismissals(BOOK, ME);
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run('2026-06-03T00:00:00.000Z', P.p2);
  assert.equal((await job.scanAllBooks()).enqueued, 1);
  const rerun = await waitNightly();
  assert.equal(rerun.mode, 'full');
  assert.ok(keys(rerun).includes(`${pair.a_id}:${pair.b_id}`), 'Paar ist wieder da');
});

test('GET blendet seither ignorierte Paare und verschwundene Figuren aus; _scan bleibt in der DB', async () => {
  const redundancyDb = require('../../db/redundancy');
  const scan = await runScan({ skipAdjacent: true });
  assert.equal(scan._scan, undefined, 'Pool geht nicht an den Poller');
  const stored = redundancyDb.getLastRun(BOOK, ME);
  assert.ok(stored._scan?.pool?.length, 'Pool für den nächsten inkrementellen Lauf gespeichert');
  const pair = scan.pairs[0];
  const dis = await srv.api('POST', `/redundancy/${BOOK}/dismissals`, { kind: 'page', a_id: pair.a_id, b_id: pair.b_id });
  assert.equal(dis.status, 200);
  try {
    const got = await srv.api('GET', `/redundancy/${BOOK}`);
    assert.equal(got.json.result._scan, undefined);
    assert.ok(!keys(got.json.result).includes(`${pair.a_id}:${pair.b_id}`), 'ignoriertes Paar bleibt nach dem Neuladen weg');
    assert.equal(got.json.result.totalFound, scan.totalFound - 1);

    redundancyDb.saveRun(BOOK, ME, 0.9, {
      ...stored,
      figures: {
        pairs: [{ a_id: 999998, b_id: 999999, score: 0.9, dupeKind: 'alias', a_name: 'Weg', b_name: 'Auch weg' }],
        hiddenPairs: [], totalFound: 1, figuresCompared: 2,
      },
    });
    const got2 = await srv.api('GET', `/redundancy/${BOOK}`);
    assert.deepEqual(got2.json.result.figures.pairs, [], 'Figur zusammengeführt oder neu angelegt → Paar weg');
    assert.equal(got2.json.result.figures.totalFound, 0);
  } finally {
    redundancyDb.clearDismissals(BOOK, ME);
  }
});

test('Nacht-Lauf: entzogener Zugriff → kein Lauf für diesen User', async () => {
  await runScan({ skipAdjacent: true });
  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run('2026-07-01T00:00:00.000Z', P.p3);
  db.prepare("UPDATE book_access SET role = 'viewer' WHERE book_id = ? AND user_email = ?").run(BOOK, ME);
  try {
    const r = await job.scanAllBooks();
    assert.equal(r.enqueued, 0, 'Viewer bekommt keinen Nacht-Lauf (Mindestrolle lektor)');
    assert.equal(ctx.shared.findActiveJobId('redundancy', BOOK, ME), null);
  } finally {
    db.prepare("UPDATE book_access SET role = 'owner' WHERE book_id = ? AND user_email = ?").run(BOOK, ME);
  }
});

test('GET meldet changedSinceRun nur bei geändertem Inhalt, nicht bei neu gestempeltem Index', async () => {
  await runScan({ skipAdjacent: true });
  require('../../db/semantic-chunks').markIndexed(BOOK, MODEL, '2099-01-01T00:00:00.000Z');
  const fresh = await srv.api('GET', `/redundancy/${BOOK}`);
  assert.equal(fresh.json.changedSinceRun, false, 'neuer Index-Stempel allein ist keine Änderung');

  db.prepare('UPDATE pages SET updated_at = ? WHERE page_id = ?').run('2026-09-01T00:00:00.000Z', P.p2);
  const changed = await srv.api('GET', `/redundancy/${BOOK}`);
  assert.equal(changed.json.changedSinceRun, true);
});
