'use strict';
// Integration: ein Buch über der 70-%-Schwelle, dessen FERTIGER Prompt noch ins Budget
// passt, lesen die urteilenden Jobs am Stück (shared/loader.js#fitsSinglePass). Hier die
// Beziehungen über Kapitel hinweg (P3b), das Erzählprofil, Buch-/Kapitelbewertung und das
// Exposé; die Kontinuität steht in kontinuitaet.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx, expose;
const USER = 'tester@test.dev';

test.before(() => { ctx = bootstrap(); expose = require('../../routes/jobs/expose'); });
test.after(() => ctx.cleanup());
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

const has = (...keys) => (e) => keys.every(k => e.schemaKeys.includes(k));
const only = (key) => (e) => e.schemaKeys.length === 1 && e.schemaKeys[0] === key;

/** Buchtext knapp über der 70-%-Schwelle: mit dem System-Prompt der Extraktion (~27K
 *  Zeichen) bleibt im kleinen Test-Fenster nur wenig Luft bis zum vollen Budget. */
const zwischenChars = () => ctx.shared.chunkLimitsFor('claude').singlePass + 5000;

function seed(bookId, chars, { chapters = 3, pages = 3 } = {}) {
  const satz = 'Anna und Bert gingen weiter. ';
  const body = '<p>' + satz.repeat(Math.ceil(chars / pages / satz.length)) + '</p>';
  const cs = Array.from({ length: chapters }, (_, i) => ({ id: bookId * 10 + i, book_id: bookId, name: `Kapitel ${i + 1}` }));
  const ps = Array.from({ length: pages }, (_, i) => ({
    id: bookId * 10 + i, book_id: bookId, chapter_id: cs[i % chapters].id, name: `Abschnitt ${i + 1}`, updated_at: '2026-01-01',
  }));
  ctx.dbSeed.setBook({ chapters: cs, pages: ps, pageBodies: Object.fromEntries(ps.map(p => [p.id, body])) });
  return cs;
}

async function run(type, bookId, fn, chapterId = null) {
  const jobId = ctx.shared.createJob(type, bookId, USER, 'job.label.review', null, chapterId);
  ctx.shared.enqueueJob(jobId, () => fn(jobId));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return job;
}

const bewertung = { gesamtnote: 4, gesamtnote_begruendung: 'ok', zusammenfassung: 'ok', fazit: 'ok', staerken: [], schwaechen: [], empfehlungen: [] };

test('Buchbewertung: über 70 %, Prompt passt → ein Call auf dem Volltext', async () => {
  seed(601, zwischenChars());
  ctx.mockAi.on(has('themen', 'funktion_kurz'), { themen: [], staerken: [], schwaechen: [], zitate: [] });
  ctx.mockAi.on(has('gesamtnote'), bewertung);
  await run('review', 601, (id) => ctx.review.runReviewJob(id, 601, 'Buch', USER));
  assert.equal(ctx.mockAi.log.length, 1);
});

test('Kapitelbewertung: über 70 %, Prompt passt → ein Call auf dem Volltext', async () => {
  const [ch] = seed(602, zwischenChars(), { chapters: 1 });
  ctx.mockAi.on(has('themen', 'funktion_kurz'), { themen: [], staerken: [], schwaechen: [], zitate: [] });
  ctx.mockAi.on(has('gesamtnote'), bewertung);
  await run('chapter-review', 602, (id) => ctx.kapitel.runChapterReviewJob(id, 602, ch.id, 'Kapitel 1', 'Buch', USER), ch.id);
  assert.equal(ctx.mockAi.log.length, 1);
});

test('Exposé: über 70 %, Prompt passt → Volltext statt Inhaltsangaben', async () => {
  seed(603, zwischenChars());
  ctx.mockAi.on(only('inhalt'), { inhalt: 'Kurz.' });
  ctx.mockAi.on(has('logline', 'klappentext'), { logline: 'L.', kurzinhalt: 'K.', synopse: 'S.', figuren: [], klappentext: 'T.' });
  const job = await run('expose', 603, (id) => expose.runExposeJob(id, 603, USER));
  assert.equal(job.result.basis, 'single');
  assert.equal(ctx.mockAi.log.length, 1);
});

const isProfilBuch = has('kapitel');
const isProfilKapitel = (e) => e.schemaKeys.includes('perspektive');

async function erzaehlprofil(bookId, chars) {
  const cs = seed(bookId, chars);
  ctx.mockAi.on(isProfilBuch, { kapitel: cs.map(c => ({ kapitel_id: c.id, kapitel: c.name, perspektive: 'ich', themen: [] })) });
  ctx.mockAi.on(isProfilKapitel, { perspektive: 'ich', themen: [] });
  ctx.mockAi.on(() => true, { zusammenfassung: 'ok', befunde: [] });
  await run('erzaehlprofil', bookId, (id) => ctx.komplett.runErzaehlprofilJob(id, bookId, 'Buch', USER, 'claude'));
  return ctx.mockAi.log.filter(isProfilKapitel).length;
}

test('Erzählprofil: über 70 %, Prompt passt → ganzes Buch in einem Call', async () => {
  assert.equal(await erzaehlprofil(604, zwischenChars()), 0, 'keine Calls je Kapitel');
});

test('Erzählprofil: Prompt sprengt das Budget → ein Call je Kapitel statt Preflight-Fehler', async () => {
  assert.equal(await erzaehlprofil(605, ctx.shared.chunkLimitsFor('claude').inputBudget - 500), 3);
});

test('Komplettanalyse P3b: über 70 %, Prompt passt → ganzes Buch als geteilter Block', async () => {
  seed(606, zwischenChars());
  const figur = (id, name, kapitel) => ({
    id, name, kurzname: name, typ: 'protagonist', beschreibung: 'x', sozialschicht: 'mitte', praesenz: 'zentral',
    kapitel: [{ name: kapitel, haeufigkeit: 1 }], beziehungen: [], eigenschaften: [], schluesselzitate: [],
  });
  const figuren = [figur('fig_anna', 'Anna', 'Kapitel 1'), figur('fig_bert', 'Bert', 'Kapitel 2')];
  ctx.mockAi.on(has('figuren', 'orte', 'assignments'), { figuren, orte: [], fakten: [], szenen: [], assignments: [] });
  ctx.mockAi.on(only('figuren'), { figuren });
  ctx.mockAi.on(only('orte'), { orte: [] });
  ctx.mockAi.on(only('beziehungen'), { beziehungen: [] });
  await run('komplett-analyse', 606, (id) => ctx.komplett.runKomplettAnalyseJob(id, 606, 'Buch', USER, 'claude'));
  const p3b = ctx.mockAi.log.filter(only('beziehungen'));
  assert.equal(p3b.length, 1);
  assert.ok(p3b[0].system.length > ctx.shared.chunkLimitsFor('claude').singlePass, 'Buchtext im System-Block');
});
