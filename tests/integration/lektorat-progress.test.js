'use strict';
// Integration: Abschnitts-Lektorat liefert den Fortschritt gegenüber dem Vorlauf
// derselben Seite als `result.progress` (docs/lektorat.md).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
});

const BOOK_ID = 210;
const PAGE_ID = 2101;
const USER = 'tester@test.dev';

function seed(body, updatedAt) {
  ctx.dbSeed.setBook({
    chapters: [{ id: 2110, book_id: BOOK_ID, name: 'Kap P' }],
    pages: [{ id: PAGE_ID, book_id: BOOK_ID, chapter_id: 2110, name: 'S 1', updated_at: updatedAt }],
    pageBodies: { [PAGE_ID]: body },
  });
}

async function runCheck(fehler) {
  ctx.mockAi.reset();
  ctx.mockAi.on(
    (e) => e.schemaKeys.includes('fehler') && e.schemaKeys.includes('szenen'),
    { fehler, szenen: [], stilanalyse: 'ok', fazit: 'ok' },
  );
  const jobId = ctx.shared.createJob('check', BOOK_ID, USER, 'job.label.checkPage', null, PAGE_ID);
  ctx.shared.enqueueJob(jobId, () => ctx.lektorat.runCheckJob(jobId, PAGE_ID, BOOK_ID, USER));
  const job = await waitForJob(ctx.shared, jobId);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return job.result;
}

test('Erster Lauf ohne Vorlauf, zweiter vergleicht gegen den ersten', async () => {
  seed('<p>Anna ging in den wald. Es war eigentlich still.</p>', '2026-05-01T10:00:00Z');
  const r1 = await runCheck([
    { typ: 'rechtschreibung', original: 'wald', korrektur: 'Wald', erklaerung: 'Substantiv.' },
    { typ: 'fuellwort', original: 'eigentlich', korrektur: '', erklaerung: 'Füllwort.' },
  ]);
  assert.equal(r1.progress, null, 'ohne Vorlauf kein Vergleich');

  seed('<p>Anna ging in den Wald. Es war eigentlich still.</p>', '2026-05-02T10:00:00Z');
  const r2 = await runCheck([
    { typ: 'fuellwort', original: 'eigentlich', korrektur: '', erklaerung: 'Füllwort.' },
    { typ: 'stil', original: 'Es war', korrektur: 'Es lag', erklaerung: 'Blass.' },
  ]);
  const p = r2.progress;
  assert.ok(p, 'progress fehlt');
  assert.equal(p.prevCount, 2);
  assert.equal(p.count, 2);
  assert.equal(p.fixed, 1);
  assert.deepEqual(p.fixedItems.map(f => f.original), ['wald']);
  assert.equal(p.remaining, 1);
  assert.equal(p.added, 1);
  assert.equal(p.notReported, 0);
});

test('History-Dedup: applied_errors_json «[]» (alles entschieden, nichts übernommen) zählt wie unentschieden', async () => {
  const fehler = [{ typ: 'rechtschreibung', original: 'wald', korrektur: 'Wald', erklaerung: 'Substantiv.' }];
  seed('<p>Anna ging in den wald.</p>', '2026-05-01T10:00:00Z');
  const r1 = await runCheck(fehler);
  ctx.dbSchema.db.prepare(`UPDATE page_checks SET applied_errors_json = '[]' WHERE id = ?`).run(r1.checkId);
  const r2 = await runCheck(fehler);
  assert.equal(r2.checkId, r1.checkId, 'identisches Ergebnis → derselbe Eintrag');
  const n = ctx.dbSchema.db.prepare('SELECT COUNT(*) AS n FROM page_checks WHERE page_id = ?').get(PAGE_ID).n;
  assert.equal(n, 1);
});

test('Vorlauf bei gleichem checked_at: der Eintrag mit kleinerer id ist der frühere', async () => {
  seed('<p>Anna ging in den wald. Es war eigentlich still.</p>', '2026-05-01T10:00:00Z');
  const db = ctx.dbSchema.db;
  const at = '2026-05-03T10:00:00.000Z';
  const ins = db.prepare(`INSERT INTO page_checks (page_id, book_id, chapter_id, checked_at, error_count, errors_json, applied_errors_json, user_email)
    VALUES (?, ?, 2110, ?, ?, ?, ?, ?)`);
  const prevErr = [
    { typ: 'rechtschreibung', original: 'wald', korrektur: 'Wald', erklaerung: 'x' },
    { typ: 'fuellwort', original: 'eigentlich', korrektur: 'im Grunde', erklaerung: 'x' },
  ];
  const a = ins.run(PAGE_ID, BOOK_ID, at, 2, JSON.stringify(prevErr),
    JSON.stringify([prevErr[0]]), USER).lastInsertRowid;
  const b = ins.run(PAGE_ID, BOOK_ID, at, 1, JSON.stringify([prevErr[1]]), null, USER).lastInsertRowid;
  assert.ok(b > a);
  const { progressSincePrevious, markRejectedSincePrevious } = require('../../routes/jobs/lektorat-page');
  const text = 'Anna ging in den wald. Es war eigentlich still.';
  const p = await progressSincePrevious(PAGE_ID, USER, { checkId: b, fehler: [prevErr[1]], text });
  assert.ok(p, 'Vorlauf a muss gefunden werden');
  assert.equal(p.prevCount, 2);
  const marked = await markRejectedSincePrevious(PAGE_ID, USER, { checkId: b, fehler: [prevErr[1]], text });
  assert.equal(marked[0].abgelehnt, true, '«eigentlich» liess der Autor in a stehen');
  // Umgekehrt: b ist für a kein Vorlauf.
  assert.equal(await progressSincePrevious(PAGE_ID, USER, { checkId: a, fehler: prevErr, text }), null);
});
