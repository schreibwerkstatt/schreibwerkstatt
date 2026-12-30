'use strict';
// «Stand» je Bereich (docs/komplett.md «Stand je Bereich»): er sagt, wann die KI einen Bereich
// zuletzt vollständig ausgewertet hat. Handänderungen, abgewählte Schritte und Läufe mit
// ausgefallenen Abschnitten verschieben ihn nicht.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const U = 'tester@test.dev', B = 97, T = '2026-01-01T00:00:00.000Z', ALT = '2026-02-01T00:00:00.000Z';
const KATALOG = ['ereignisse', 'fakten', 'figuren', 'orte', 'songs', 'szenen'];
const NUR_KATALOG = { kontinuitaet: false, erzaehlprofil: false, coverage: false, figurAlter: false, schulweg: false, stationen: false };
const db = () => ctx.dbSchema.db;
const stand = () => require('../../db/analysis-stand').loadAnalysisStand(B, U);
const neu = () => Object.entries(stand()).filter(([, s]) => s.at > ALT).map(([k]) => k).sort();
const altern = () => db().prepare('UPDATE analysis_stand SET analysed_at = ? WHERE book_id = ?').run(ALT, B);

function seedBook(texts = {}, len = 1) {
  const ids = [9701, 9702, 9703, 9704];
  ctx.dbSeed.setBook({
    chapters: [{ id: 9791, book_id: B, name: 'Teil 1' }, { id: 9792, book_id: B, name: 'Teil 2' }],
    pages: ids.map((id, i) => ({ id, book_id: B, chapter_id: i < 2 ? 9791 : 9792, name: `S${i + 1}`, updated_at: T })),
    pageBodies: Object.fromEntries(ids.map(id => [id, `<p>${'Anna ging weiter durch das Land, und niemand sah ihr nach. '.repeat(len)}${texts[id] || ''}</p>`])),
  });
}

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  seedBook();
  for (const t of ['analysis_stand', 'job_checkpoints', 'job_runs', 'world_facts', 'zeitstrahl_events', 'locations', 'figure_scenes', 'figures']) {
    db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(B);
  }
  db().prepare('DELETE FROM komplett_page_state').run();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
});

const keys = (...k) => (e) => k.every(x => e.schemaKeys.includes(x));
const isDelta = keys('neu', 'geaendert', 'weg');
const leer = { figuren: [], orte: [], songs: [], szenen: [], ereignisse: [], fakten: [], beziehungen: [] };
const antwort = { neu: leer, geaendert: leer, weg: [] };

async function lauf(type, fn) {
  const shared = require('../../routes/jobs/shared');
  const jobId = shared.createJob(type, B, U, 'job.label.komplett');
  shared.enqueueJob(jobId, () => fn(jobId));
  const job = await waitForJob(shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'done', job.error);
  return job;
}
const delta = () => lauf('komplett-delta', (id) =>
  require('../../routes/jobs/komplett/delta/job').runKomplettDeltaJob(id, B, 'Buch', U, {}));
const voll = (scope = {}) => lauf('komplett-analyse', (id) =>
  require('../../routes/jobs/komplett/job').runKomplettAnalyseJob(id, B, 'Buch', U, undefined, { scope: { ...NUR_KATALOG, ...scope } }));

/** Volllauf-Antworten: Figuren, sonst leer. */
function mockVoll() {
  const fig = { id: 'fig_1', name: 'Anna', kurzname: 'Anna', typ: 'hauptfigur', beschreibung: 'x', kapitel: [{ name: 'Teil 1', haeufigkeit: 1 }], beziehungen: [], eigenschaften: [], schluesselzitate: [] };
  const ort = { id: 'ort_1', name: 'Land', typ: 'natur', beschreibung: 'weit', kapitel: [{ name: 'Teil 1', haeufigkeit: 1 }], figuren_namen: ['Anna'] };
  ctx.mockAi.on(() => true, { figuren: [fig], orte: [ort], songs: [], fakten: [], szenen: [], assignments: [], beziehungen: [], gruppen: [], ereignisse: [], paare: [], figuren_neu: [] });
}

test('Volllauf: alle Bereiche des Katalogs mit Zeit und Modell; der abgewählte behält seinen Stand', async () => {
  mockVoll();
  await voll();
  assert.deepEqual(neu(), KATALOG);
  assert.ok(stand().figuren.model);
  assert.equal(stand().figuren.delta, false);

  altern();
  seedBook({ 9702: 'Clara kam dazu.' });
  await voll({ ereignisse: false, songs: false });
  assert.deepEqual(neu(), ['fakten', 'figuren', 'orte', 'szenen']);
  assert.equal(stand().ereignisse.at, ALT);
});

test('Handänderung an einem Schauplatz verschiebt den Stand nicht', async () => {
  mockVoll();
  await voll();
  altern();
  db().prepare("UPDATE locations SET beschreibung = 'von Hand', updated_at = '2026-12-30T10:00:00.000Z' WHERE book_id = ?").run(B);
  assert.equal(stand().orte.at, ALT);
});

test('Delta-Lauf: alle Bereiche, als «nur Änderungen» erkennbar; ohne Änderung bleiben Modell und Laufart', async () => {
  mockVoll();
  await voll();
  altern();
  await delta();
  assert.deepEqual(neu(), KATALOG);
  assert.equal(stand().figuren.delta, false, 'nichts geändert: es zählt weiter der Volllauf');

  altern();
  ctx.mockAi.reset();
  ctx.mockAi.on(isDelta, antwort);
  seedBook({ 9702: 'Neu geschrieben.' });
  await delta();
  assert.deepEqual(neu(), KATALOG);
  assert.equal(stand().figuren.delta, true);
  assert.ok(stand().figuren.model);
});

test('Delta-Lauf mit ausgefallenem Block: der Stand bleibt', async () => {
  const L = 1050; // ~60K Zeichen je Abschnitt: mehrere Blöcke
  seedBook({}, L);
  const M = { ...require('../../routes/jobs/komplett/textstand'), ...require('../../db/komplett-page-state') };
  M.savePageStates(U, { clean: M.snapshotTextState((await M.detectTextChanges(B, U)).contents) });
  require('../../db/analysis-stand').markAnalysed(B, U, KATALOG, { model: 'm' });
  altern();
  seedBook({ 9701: 'Neu A.', 9703: 'Neu C.' }, L);
  ctx.mockAi.on((e) => isDelta(e) && e.prompt.includes('id="A9701"'), { neu: {} });
  ctx.mockAi.on(isDelta, antwort);
  const job = await delta();
  assert.ok(job.result.warnings.some(w => w.key === 'job.warn.deltaBlocksFailed'));
  assert.deepEqual(neu(), []);
});

test('ein in der Extraktion ausgefallenes Kapitel hält den Stand zurück', () => {
  const { katalogBereiche } = require('../../routes/jobs/komplett/lauf-abschluss');
  const alles = { orte: true, szenen: true, ereignisse: true, songs: true };
  assert.deepEqual(katalogBereiche(alles, null).sort(), KATALOG);
  assert.deepEqual(katalogBereiche({ ...alles, szenen: false }, { teilweise: false }).sort(), KATALOG.filter(k => k !== 'szenen'));
  assert.deepEqual(katalogBereiche(alles, { teilweise: true }), []);
  // Schritt ausgefallen, der alte Bestand blieb stehen: nur dieser Bereich behält seinen Stand.
  const mit = (key) => katalogBereiche(alles, null, [{ key }]).sort();
  assert.deepEqual(mit('job.warn.orteKollaps'), KATALOG.filter(k => k !== 'orte'));
  assert.deepEqual(mit('job.warn.songsKollaps'), KATALOG.filter(k => k !== 'songs'));
  assert.deepEqual(mit('job.warn.timelineFailed'), KATALOG.filter(k => k !== 'ereignisse'));
  assert.deepEqual(mit('job.warn.relationConflicts'), KATALOG);
});

test('Delta-Lauf: gescheiterter Zeitstrahl und ein offener Volllauf-Schritt behalten ihren Stand', async () => {
  mockVoll();
  await voll();
  const { saveCheckpoint } = require('../../db/job-checkpoints');
  const { CONSOLIDATION_CP_TYPE } = require('../../db/komplett-page-state');
  saveCheckpoint(CONSOLIDATION_CP_TYPE, B, U, { sig: null, offen: ['job.warn.orteKollaps'] });
  altern();
  await delta();
  assert.deepEqual(neu(), KATALOG.filter(k => k !== 'orte'), 'nichts geändert');
  altern();
  seedBook({ 9702: 'Neu geschrieben.' });
  ctx.mockAi.reset();
  ctx.mockAi.on(isDelta, antwort);
  await delta();
  assert.deepEqual(neu(), KATALOG.filter(k => k !== 'orte'), 'nur Änderungen');
});

test('ein nachgeholter Zeitstrahl hält den Stand der Ereignisse nicht weiter zurück', async () => {
  mockVoll();
  await voll();
  const { saveCheckpoint } = require('../../db/job-checkpoints');
  const { CONSOLIDATION_CP_TYPE } = require('../../db/komplett-page-state');
  saveCheckpoint(CONSOLIDATION_CP_TYPE, B, U, { sig: null, offen: ['job.warn.timelineFailed'] });
  const { computeKomplettDelta } = require('../../routes/jobs/komplett/indikation');
  assert.equal((await computeKomplettDelta(B, U)).katalogOffen, false, 'der Dialog rät nicht zu einem Lauf, der nichts mehr nachzuholen hat');
  altern();
  await delta();
  assert.deepEqual(neu(), KATALOG);
});

test('Teil-Lauf: ein offener Schritt, den er nicht nachholt, bleibt für den Delta-Lauf offen', async () => {
  mockVoll();
  await voll();
  const { saveCheckpoint, loadCheckpoint } = require('../../db/job-checkpoints');
  const { CONSOLIDATION_CP_TYPE } = require('../../db/komplett-page-state');
  saveCheckpoint(CONSOLIDATION_CP_TYPE, B, U, { sig: null, offen: ['job.warn.songsKollaps', 'job.warn.songsKonsolidierungDegraded', 'job.warn.crossChapterFailed', 'job.warn.orteKollaps'] });
  await voll({ songs: false, beziehungen: false });
  assert.deepEqual(loadCheckpoint(CONSOLIDATION_CP_TYPE, B, U)?.offen, ['job.warn.songsKollaps', 'job.warn.songsKonsolidierungDegraded', 'job.warn.crossChapterFailed']);
  altern();
  await delta();
  assert.deepEqual(neu(), KATALOG.filter(k => k !== 'songs'));
});
