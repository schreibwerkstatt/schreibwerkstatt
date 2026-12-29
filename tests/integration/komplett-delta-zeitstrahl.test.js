'use strict';
// Integration: Zeitstrahl im Delta-Lauf (db/komplett-zeitstrahl-stand.js). Er wird genau dann
// neu gebaut, wenn er nicht zu den gespeicherten Ereignissen passt: ein Aufbau ohne Anlass
// kostet einen KI-Call über alle Ereignisse, ein verpasster lässt die Karte still veralten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 94, T = '2026-01-01T00:00:00.000Z';
const TEXT = 'Anna ging weiter durch das Land, und niemand sah ihr nach. ';
const db = () => ctx.dbSchema.db;
const M = () => ({ ...require('../../routes/jobs/komplett/textstand'), ...require('../../db/komplett-page-state') });

function seedBook(texts = {}) {
  const ids = [9401, 9402];
  ctx.dbSeed.setBook({
    chapters: [{ id: 9491, book_id: B, name: 'Teil 1' }],
    pages: ids.map((id, i) => ({ id, book_id: B, chapter_id: 9491, name: `S${i + 1}`, updated_at: T })),
    pageBodies: Object.fromEntries(ids.map(id => [id, `<p>${TEXT}${texts[id] || ''}</p>`])),
  });
}
const addEvent = (id, jahr) => db().prepare(`INSERT INTO figure_events (id, figure_id, datum, datum_label, datum_year, ereignis, page_id, chapter_id, sort_order)
  VALUES (?, 9401, ?, ?, ?, ?, 9401, 9491, ?)`).run(id, String(jahr), String(jahr), jahr, `Ereignis ${jahr}`, id);

test.beforeEach(async () => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  for (const t of ['figure_scenes', 'figures', 'zeitstrahl_events', 'job_runs', 'job_checkpoints']) db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  seedBook();
  db().prepare('INSERT INTO figures (id, book_id, fig_id, name, user_email, updated_at, ki_name, sort_order) VALUES (?,?,?,?,?,?,?,?)').run(9401, B, 'fig_1', 'Anna', U, T, 'Anna', 0);
  for (let i = 0; i < 6; i++) addEvent(9400 + i, 1990 + i);
  M().savePageStates(U, { clean: M().snapshotTextState((await M().detectTextChanges(B, U)).contents) });
});

const isDelta = (e) => ['neu', 'geaendert', 'weg'].every(k => e.schemaKeys.includes(k));
const isTimeline = (e) => !isDelta(e) && e.schemaKeys.includes('gruppen');
const answer = (o = {}) => ({
  neu: { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...o.neu },
  geaendert: { figuren: [], orte: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [], ...o.geaendert },
  weg: o.weg || [], songs_im_text: [],
});
const event = (ereignis, jahr) => ({
  abschnitt: 'A9402', ereignis, typ: 'persoenlich', subtyp: 'sonstiges', datum: String(jahr), datum_label: String(jahr), datum_year: jahr,
  figuren: [{ id: 'K9401', bedeutung: '' }],
});
// Alle Ereignisse eine Gruppe; Nummern über das Ende hinaus zählen nicht.
const KONSOLIDIERT = { gruppen: [{ nummern: [1, 2, 3, 4, 5, 6, 7, 8, 9], ereignis: 'Konsolidiert', bedeutung: '' }] };
const timelineCalls = () => ctx.mockAi.log.filter(isTimeline).length;
const zeitstrahl = () => db().prepare('SELECT ereignis FROM zeitstrahl_events WHERE book_id = ? ORDER BY sort_order').all(B).map(r => r.ereignis);

async function run() {
  const shared = require('../../routes/jobs/shared');
  const { runKomplettDeltaJob } = require('../../routes/jobs/komplett/delta/job');
  const jobId = shared.createJob('komplett-delta', B, U, 'job.label.komplettDelta');
  shared.enqueueJob(jobId, () => runKomplettDeltaJob(jobId, B, 'Buch', U, {}));
  return waitForJob(shared, jobId);
}
/** Ein Lauf mit geändertem S2, dessen Zeitstrahl-Call `timeline` beantwortet. */
async function runWith(delta, timeline = KONSOLIDIERT, text = 'Neu geschrieben.') {
  seedBook({ 9402: text });
  ctx.mockAi.reset();
  ctx.mockAi.on(isDelta, answer(delta));
  ctx.mockAi.on(isTimeline, timeline);
  return run();
}
const abort = () => { throw Object.assign(new Error('abgebrochen'), { name: 'AbortError' }); };

test('Ereignisse unverändert: der Zeitstrahl bleibt, kein KI-Call', async () => {
  db().prepare(`INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis, typ, sort_order, updated_at) VALUES (?,?,'1990','Bestand','persoenlich',0,?)`).run(B, U, T);
  const job = await runWith({});
  assert.equal(job.status, 'done', job.error);
  assert.equal(timelineCalls(), 0);
  assert.deepEqual(zeitstrahl(), ['Bestand']);
});

test('ein neues Ereignis: genau ein Aufbau, der nächste Lauf ohne neues Ereignis keiner', async () => {
  await runWith({ neu: { ereignisse: [event('Anna zieht um', 1999)] } });
  assert.equal(timelineCalls(), 1);
  assert.deepEqual(zeitstrahl(), ['Konsolidiert']);
  await runWith({}, KONSOLIDIERT, 'Nochmals anders.');
  assert.equal(timelineCalls(), 0);
  assert.deepEqual(zeitstrahl(), ['Konsolidiert']);
});

test('Abbruch vor dem Zeitstrahl: der nächste Lauf holt ihn nach, auch ohne Textänderung', async () => {
  let job = await runWith({ neu: { ereignisse: [event('Anna zieht um', 1999)] } }, abort);
  assert.equal(job.status, 'cancelled');
  assert.deepEqual(zeitstrahl(), []);
  ctx.mockAi.reset();
  ctx.mockAi.on(isTimeline, KONSOLIDIERT);
  job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.empty, undefined);
  assert.equal(ctx.mockAi.log.length, 1, 'nur der Zeitstrahl, kein Block');
  assert.deepEqual(zeitstrahl(), ['Konsolidiert']);
  ctx.mockAi.reset();
  assert.equal((await run()).result.empty, true);
});

test('Start-Dialog: ein offener Zeitstrahl ist gemeldet und macht den Lauf möglich', async () => {
  const { computeKomplettDelta } = require('../../routes/jobs/komplett/indikation');
  db().prepare(`INSERT INTO job_runs (job_id, type, book_id, user_email, status, queued_at, started_at, ended_at)
    VALUES ('voll-94','komplett-analyse',?,?,'done',?,?,?)`).run(B, U, '2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', '2026-02-01T01:00:00.000Z');
  let d = await computeKomplettDelta(B, U);
  assert.equal(d.textstand.zeitstrahlOffen, false);
  assert.equal(d.verdict.level, 'skip');
  await runWith({ neu: { ereignisse: [event('Anna zieht um', 1999)] } }, abort);
  d = await computeKomplettDelta(B, U);
  assert.equal(d.textstand.zeitstrahlOffen, true);
  assert.equal(d.verdict.level, 'optional');
});

test('letztes Ereignis fällt weg: der Zeitstrahl wird geleert', async () => {
  db().prepare('DELETE FROM figure_events WHERE figure_id = 9401').run();
  db().prepare(`INSERT INTO figure_events (id, figure_id, datum, ereignis, page_id, chapter_id, sort_order) VALUES (9450, 9401, '1990', 'Letztes', 9402, 9491, 0)`).run();
  db().prepare(`INSERT INTO zeitstrahl_events (book_id, user_email, datum, ereignis, typ, sort_order, updated_at) VALUES (?,?,'1990','Letztes','persoenlich',0,?)`).run(B, U, T);
  const job = await runWith({ weg: [{ id: 'E9450', grund: 'x' }] });
  assert.equal(job.status, 'done', job.error);
  assert.deepEqual(zeitstrahl(), []);
});

test('Ersatz nach einem gescheiterten Aufbau: gilt nicht als offen, der nächste Abgleich versucht es neu', async () => {
  let job = await runWith({ neu: { ereignisse: [event('Anna zieht um', 1999)] } }, { falsch: true });
  assert.ok(job.result.warnings.some(w => w.key === 'job.warn.zeitstrahlDegraded'));
  assert.equal(zeitstrahl().length, 7);
  ctx.mockAi.reset();
  assert.equal((await run()).result.empty, true, 'der Zeitstrahl ist vollständig, nur nicht geglättet');
  job = await runWith({}, KONSOLIDIERT, 'Nochmals anders.');
  assert.equal(timelineCalls(), 1);
  assert.deepEqual(zeitstrahl(), ['Konsolidiert']);
});

test('geleert, bevor neu gebaut wird (Volllauf): offen, bis der Aufbau gelingt; gleiche Ereignisse kosten keinen zweiten Call', async () => {
  await runWith({ neu: { ereignisse: [event('Anna zieht um', 1999)] } });
  const { openTimeline, timelineOpen } = require('../../db/komplett-zeitstrahl-stand');
  openTimeline(B, U);
  assert.equal(timelineOpen(B, U), true);
  assert.deepEqual(zeitstrahl(), []);
  ctx.mockAi.reset();
  const job = await run();
  assert.equal(job.status, 'done', job.error);
  assert.equal(ctx.mockAi.log.length, 0, 'gespeicherte Antwort zu denselben Ereignissen');
  assert.deepEqual(zeitstrahl(), ['Konsolidiert']);
  assert.equal(timelineOpen(B, U), false);
});
