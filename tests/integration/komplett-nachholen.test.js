'use strict';
// Integration: Was ein Lauf nicht geschafft hat, holt der nächste nach (docs/komplett.md F5).
//
// Der Konsolidierungs-Checkpoint behauptet «der Katalog entspricht dieser Extraktion».
// Steht er auch nach einem ausgefallenen Schritt, bleibt der Ersatz für immer im Katalog:
// jeder weitere Lauf überspringt die Konsolidierung, solange sich kein Text ändert.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const USER = 'tester@test.dev';
const BOOK_ID = 86;
const db = () => ctx.dbSchema.db;
const NUR_KATALOG = { kontinuitaet: false, erzaehlprofil: false, coverage: false, figurAlter: false, schulweg: false, stationen: false };

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  for (const t of ['job_checkpoints', 'job_runs', 'zeitstrahl_events', 'locations', 'figure_scenes', 'figures']) {
    db().prepare(`DELETE FROM ${t} WHERE book_id = ?`).run(BOOK_ID);
  }
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
  // Rückfrage bei gleichem Rufnamen AUS («Anna» steht hier in jedem Kapitel):
  // ein Call mehr, eigener Test in komplett-namensvettern.test.js.
  s.set('ai.komplett.entity_match_judge', false);
});

const SATZ = 'Anna ging weiter durch das Land. ';
// 3 Kapitel à ~40K Zeichen → Multi-Pass, ein Chunk je Kapitel.
let stempel = 0;
function seedBook(texts = {}) {
  const updated_at = new Date(Date.UTC(2026, 0, 1, 0, 0, stempel++)).toISOString();
  ctx.dbSeed.setBook({
    chapters: [1, 2, 3].map(i => ({ id: 2600 + i, book_id: BOOK_ID, name: `Kapitel ${i}` })),
    pages: [1, 2, 3].map(i => ({ id: 3600 + i, book_id: BOOK_ID, chapter_id: 2600 + i, name: `Seite ${i}`, updated_at })),
    pageBodies: Object.fromEntries([1, 2, 3].map(i => [3600 + i, `<p>${SATZ.repeat(1215)}${texts[3600 + i] || ''}</p>`])),
  });
}

const isP1 = (e) => ['figuren', 'orte', 'assignments'].every(k => e.schemaKeys.includes(k));
const nur = (key) => (e) => e.schemaKeys.length === 1 && e.schemaKeys.includes(key);
const isOrte = nur('orte'), isSongs = nur('songs'), isFiguren = nur('figuren'), isP3b = nur('beziehungen');
const isZeitstrahl = (e) => e.schemaKeys.includes('gruppen');
const isKontinuitaet = (e) => e.schemaKeys.includes('zusammenfassung') && e.schemaKeys.includes('probleme');
const chapterOf = (e) => (e.prompt.match(/Kapitel «?(Kapitel \d)/) || [])[1] || 'Kapitel 1';
const kaputt = { __raw: { text: '{"', truncated: true } };

const fig = (id, name, kapitel) => ({
  id, name, kurzname: name, typ: 'nebenfigur', beschreibung: `${name} im Land`, sozialschicht: 'mitte', praesenz: 'regelmaessig',
  kapitel: [{ name: kapitel, haeufigkeit: 1 }], beziehungen: [], eigenschaften: [], schluesselzitate: [],
});
const ort = (name, kapitel, beschreibung = 'weit') => ({
  id: 'ort_1', name, typ: 'natur', beschreibung, kapitel: [{ name: kapitel, haeufigkeit: 1 }], figuren_namen: ['Anna'],
});
const LAND = { 'Kapitel 1': 'Waldhütte', 'Kapitel 2': 'Bergsee', 'Kapitel 3': 'Bahnhof' };
const ereignisse = (n) => Array.from({ length: n }, (_, i) => ({
  datum: String(2020 + i), datum_label: String(2020 + i), datum_year: 2020 + i, subtyp: 'wendepunkt',
  ereignis: `Ereignis ${i + 1}`, typ: 'persoenlich', bedeutung: 'wichtig', kapitel: 'Kapitel 1', seite: 'Seite 1',
}));

/** Antworten des Modells. `ausfall`: Schritte (Matcher), deren Call beim ersten Mal scheitert. */
function mocks({ ausfall = null, orteJeKapitel = (k) => [ort(LAND[k], k)], events = 0, songs = [] } = {}) {
  let offen = !!ausfall;
  if (ausfall) ctx.mockAi.on((e) => offen && ausfall(e), () => { offen = false; return kaputt; });
  ctx.mockAi.on(isP1, (e) => {
    const k = chapterOf(e);
    return {
      figuren: [fig('fig_1', 'Anna', k), fig('fig_2', 'Bert', k)], orte: orteJeKapitel(k), songs, szenen: [], fakten: [],
      assignments: [{ figur_name: 'Anna', lebensereignisse: k === 'Kapitel 1' ? ereignisse(events) : [] }],
    };
  });
  ctx.mockAi.on(isFiguren, { figuren: [fig('fig_1', 'Anna', 'Kapitel 1'), fig('fig_2', 'Bert', 'Kapitel 1')] });
  ctx.mockAi.on(isOrte, { orte: [{ ...ort('Das Land', 'Kapitel 1'), quellnamen: Object.values(LAND) }] });
  ctx.mockAi.on(isSongs, { songs });
  ctx.mockAi.on(isP3b, { beziehungen: [] });
  ctx.mockAi.on(isZeitstrahl, { gruppen: [{ nummern: [1, 2, 3, 4, 5, 6], ereignis: 'Zusammengefasst', bedeutung: '' }] });
  ctx.mockAi.on(isKontinuitaet, { zusammenfassung: 'Stimmig.', probleme: [], begruendung: '' });
}

async function run(scope = NUR_KATALOG) {
  const vorher = ctx.mockAi.log.length;
  const jobId = ctx.shared.createJob('komplett-analyse', BOOK_ID, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, BOOK_ID, 'Buch', USER, 'claude', { scope }));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return { job, calls: ctx.mockAi.log.slice(vorher).filter(e => e.jobType === 'komplett-analyse'), warn: job.result.warnings.map(w => w.key) };
}
const aktiveOrte = () => db().prepare('SELECT name FROM locations WHERE book_id = ? AND stale = 0 ORDER BY name').all(BOOK_ID).map(r => r.name);
const indikation = () => require('../../routes/jobs/komplett/indikation').computeKomplettDelta(BOOK_ID, USER);

test('ausgefallene Schauplatz-Konsolidierung: der nächste Lauf holt sie nach, der übernächste überspringt', async () => {
  seedBook();
  mocks({ ausfall: isOrte });
  const erster = await run();
  assert.deepEqual(erster.warn, ['job.warn.orteKonsolidierungDegraded']);
  assert.deepEqual(aktiveOrte(), ['Bahnhof', 'Bergsee', 'Waldhütte']);

  const zweiter = await run();
  assert.equal(zweiter.job.result.consolidationSkipped, undefined, 'der offene Schritt läuft nochmals');
  assert.equal(zweiter.calls.filter(isOrte).length, 1);
  assert.equal(zweiter.calls.filter(isP1).length, 0, 'gelesen wird nichts neu');
  assert.deepEqual(zweiter.warn, []);
  assert.deepEqual(aktiveOrte(), ['Das Land']);

  const dritter = await run();
  assert.equal(dritter.job.result.consolidationSkipped, true);
  assert.equal(dritter.calls.length, 0);
});

test('ausgefallene kapitelübergreifende Beziehungen werden nachgeholt', async () => {
  seedBook();
  mocks({ ausfall: isP3b });
  assert.deepEqual((await run()).warn, ['job.warn.crossChapterFailed']);
  const zweiter = await run();
  assert.equal(zweiter.calls.filter(isP3b).length, 1);
  assert.deepEqual(zweiter.warn, []);
});

test('was derselbe Text wieder gleich ergäbe, hält den Checkpoint nicht offen', async () => {
  // Die Antwort passte nicht unters Ausgabe-Limit: ein weiterer Lauf entschiede genauso.
  seedBook();
  const viele = (k) => Array.from({ length: 40 }, (_, i) => ort(`${k} Ort ${i}`, k, 'Beschreibung '.repeat(40)));
  mocks({ orteJeKapitel: viele });
  const erster = await run();
  assert.deepEqual(erster.warn, ['job.warn.orteKonsolidierungDegraded']);
  assert.equal(erster.calls.filter(isOrte).length, 0);
  assert.equal((await run()).job.result.consolidationSkipped, true);
});

test('offener Schritt: der Textstand gilt, die Indikation rät zum Lauf und nennt den Grund', async () => {
  seedBook();
  mocks({ ausfall: isOrte });
  await run();
  const offen = await indikation();
  assert.equal(offen.textstand.changed, 0, 'gelesen und gespeichert ist der Text');
  assert.equal(offen.textstand.sicher, true);
  assert.equal(offen.katalogOffen, true);
  assert.equal(offen.verdict.level, 'optional');
  await run();
  const fertig = await indikation();
  assert.equal(fertig.katalogOffen, false);
  assert.equal(fertig.verdict.level, 'skip');
});

test('roher Zeitstrahl: der nächste Lauf holt nur ihn nach, auch wenn der Katalog unverändert ist', async () => {
  seedBook();
  mocks({ ausfall: isZeitstrahl, events: 6 });
  assert.deepEqual((await run()).warn, ['job.warn.zeitstrahlDegraded']);
  const zweiter = await run();
  assert.equal(zweiter.job.result.consolidationSkipped, true);
  assert.deepEqual(zweiter.calls.map(e => isZeitstrahl(e)), [true]);
  assert.deepEqual(db().prepare('SELECT ereignis FROM zeitstrahl_events WHERE book_id = ?').all(BOOK_ID).map(r => r.ereignis), ['Zusammengefasst']);
  assert.equal((await run()).calls.length, 0);
});

test('unveränderter Katalog: eine gewählte Prüfung läuft, wenn sie diesen Stand noch nicht gelesen hat', async () => {
  seedBook();
  mocks();
  assert.equal((await run()).job.result.pruefJobs, undefined);

  const mitPruefung = { ...NUR_KATALOG, kontinuitaet: true };
  const zweiter = await run(mitPruefung);
  assert.equal(zweiter.job.result.consolidationSkipped, true);
  const jobId = zweiter.job.result.pruefJobs?.kontinuitaet;
  assert.ok(jobId, 'die gewählte Prüfung ist eingereiht');
  assert.equal((await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 })).status, 'done');

  const dritter = await run(mitPruefung);
  assert.equal(dritter.job.result.consolidationSkipped, true);
  assert.equal(dritter.job.result.pruefJobs, undefined, 'derselbe Stand wird nicht zweimal geprüft');
});

test('Teil-Lauf über neuen Text: der Checkpoint des alten Stands gilt nicht mehr', async () => {
  // Sonst träfe er wieder zu, sobald der Text zurückgedreht ist, obwohl der Teil-Lauf den
  // Katalog dazwischen neu geschrieben hat.
  seedBook();
  mocks();
  await run();
  seedBook({ 3602: 'Clara kam dazu.' });
  ctx.mockAi.reset();
  mocks({ orteJeKapitel: (k) => [ort(`${LAND[k]} am Meer`, k)] });
  await run({ ...NUR_KATALOG, songs: false });
  assert.equal(ctx.dbSchema.loadCheckpoint('komplett-consolidation', BOOK_ID, USER), null);
  seedBook();
  assert.equal((await run()).job.result.consolidationSkipped, undefined);
});
