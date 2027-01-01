'use strict';
// Integration: Buchwissen für grosse Bücher (docs/inhaltsangaben.md).
//   - Job `page-summaries` (Mock-AI): fasst lange Abschnitte zusammen, übernimmt
//     kurze wörtlich, ruft bei unverändertem Text keine KI und fasst nach einer
//     Textänderung neu zusammen.
//   - list_chapters: `inhalt` (Tupel mit Inhaltsangabe, veraltet markiert, fehlende
//     im Hinweis), `chapter_id` (Teilbaum), `zeitraum` (datierte Abschnitte + Rückblicke).
//   - search_passages mit `zeitraum`.
//   - get_location_profile: Abschnitte per Namensscan; list_world_facts: page_id aus `seite`.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx, TOOLS, db;
const U = 'alice@example.com';
const BOOK = 9301;
const DIARY = 9302;
const BIG = 9303; // zwei Abschnitte über dem Zeichen-Deckel eines Calls → zwei Calls
const HALF = 9304;  // zwei lange Abschnitte in einem Call, der abschneidet → halbieren
const EMPTY = 9305; // ein leerer Abschnitt neben einem langen
const RACE = 9306;  // Abschnitt wird gespeichert, während der KI-Call läuft
const WIDE = 9307;  // ein Kapitel mit 40 Abschnitten (list_chapters-Paginierung)
const MISS = 9308;  // zwei lange Abschnitte in einem Call, die Antwort lässt einen aus
const CONN = 9309;  // erster Call scheitert am Connect-Timeout, zweiter liefert die Angabe
const call = (name, input = {}, bookId = BOOK) => TOOLS[name](input, { bookId, userEmail: U, inputBudgetChars: 100000 });

const LONG = (s) => `<p>${(s + ' ').repeat(40)}</p>`; // > 400 Zeichen → KI-Pfad

function seed() {
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Roman' }, { id: DIARY, name: 'Tagebuch' }, { id: BIG, name: 'Lang' },
      { id: HALF, name: 'Halbieren' }, { id: EMPTY, name: 'Leer' }, { id: RACE, name: 'Rennen' }, { id: WIDE, name: 'Breit' },
      { id: MISS, name: 'Ausgelassen' }, { id: CONN, name: 'Wackelnetz' }],
    chapters: [
      { id: 93011, book_id: BOOK, name: 'Teil Eins', position: 0 },
      { id: 93012, book_id: BOOK, name: 'Teil Zwei', position: 1 },
      { id: 93021, book_id: DIARY, name: '2005', position: 0 },
      { id: 93031, book_id: BIG, name: 'Alles', position: 0 },
      { id: 93041, book_id: HALF, name: 'Eins', position: 0 },
      { id: 93051, book_id: EMPTY, name: 'Eins', position: 0 },
      { id: 93061, book_id: RACE, name: 'Eins', position: 0 },
      { id: 93071, book_id: WIDE, name: 'Ein grosses Kapitel', position: 0 },
      { id: 93081, book_id: MISS, name: 'Eins', position: 0 },
      { id: 93091, book_id: CONN, name: 'Eins', position: 0 },
    ],
    pages: [
      { id: 930101, book_id: BOOK, chapter_id: 93011, name: 'Ankunft', position: 0, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 930102, book_id: BOOK, chapter_id: 93011, name: 'Kurz', position: 1, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 930103, book_id: BOOK, chapter_id: 93012, name: 'Abschied', position: 0, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 930201, book_id: DIARY, chapter_id: 93021, name: '2005-03-02', position: 0 },
      { id: 930202, book_id: DIARY, chapter_id: 93021, name: '2005-03-20', position: 1 },
      { id: 930203, book_id: DIARY, chapter_id: 93021, name: '2005-07-01', position: 2 },
      { id: 930301, book_id: BIG, chapter_id: 93031, name: 'Schleife', position: 0 },
      { id: 930302, book_id: BIG, chapter_id: 93031, name: 'Ruhe', position: 1 },
      { id: 930401, book_id: HALF, chapter_id: 93041, name: 'Erster', position: 0 },
      { id: 930402, book_id: HALF, chapter_id: 93041, name: 'Zweiter', position: 1 },
      { id: 930501, book_id: EMPTY, chapter_id: 93051, name: 'Leer', position: 0 },
      { id: 930502, book_id: EMPTY, chapter_id: 93051, name: 'Voll', position: 1 },
      { id: 930601, book_id: RACE, chapter_id: 93061, name: 'Bewegt', position: 0, updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 930801, book_id: MISS, chapter_id: 93081, name: 'Erster', position: 0 },
      { id: 930802, book_id: MISS, chapter_id: 93081, name: 'Zweiter', position: 1 },
      { id: 930901, book_id: CONN, chapter_id: 93091, name: 'Ankunft', position: 0 },
      ...Array.from({ length: 40 }, (_, i) => ({ id: 930701 + i, book_id: WIDE, chapter_id: 93071, name: `Tag ${i + 1}`, position: i })),
    ],
    pageBodies: {
      930101: LONG('Mara kommt am Hafen von Genua an.'),
      930102: '<p>Ein kurzer Satz.</p>',
      930103: LONG('Mara verlässt Genua mit dem Nachtzug.'),
      930201: '<p>Heute Handy gekauft.</p>',
      930202: '<p>Telefon wieder kaputt.</p>',
      930203: '<p>Ferien am Meer, kein Handy.</p>',
      930301: `<p>${'Endlos kreist das Gespräch. '.repeat(1100)}</p>`,
      930302: `<p>${'Still liegt der See. '.repeat(1400)}</p>`,
      930401: LONG('Ole baut ein Floss.'),
      930402: LONG('Ole treibt auf dem Fluss.'),
      930501: '<p></p>',
      930502: LONG('Lia pflanzt einen Baum.'),
      930601: LONG('Tom fährt los.'),
      930801: LONG('Pia packt den Koffer.'),
      930802: LONG('Pia steigt in den Bus.'),
      930901: LONG('Tom erreicht den Bahnhof.'),
      ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [930701 + i, `<p>Eintrag ${i + 1}.</p>`])),
    },
  });
  require('../../lib/search').reindexAll();
}

test.before(() => {
  ctx = bootstrap();
  TOOLS = require('../../routes/jobs/chat-tools').TOOLS;
  db = require('../../db/connection').db;
  seed();
});
test.after(() => { ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); });

function runSummaries(bookId) {
  const { runPageSummariesJob } = require('../../routes/jobs/page-summaries');
  const jobId = ctx.shared.createJob('page-summaries', bookId, U, 'job.label.pageSummaries');
  ctx.shared.enqueueJob(jobId, () => runPageSummariesJob(jobId, bookId, U));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
}

const summariesCalls = () => ctx.mockAi.log.filter(e => e.schemaKeys.includes('angaben'));
function answerSummaries() {
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben'), (e) => {
    // Nummern aus dem Prompt lesen — die Antwort deckt jeden Abschnitt.
    const nrs = [...e.prompt.matchAll(/nr="(\d+)"/g)].map(m => Number(m[1]));
    return { angaben: nrs.map(nr => ({ nr, inhalt: `Angabe ${nr}: ${/Nachtzug/.test(e.prompt) && nr === nrs.length ? 'Abreise' : 'Ankunft'}` })) };
  });
}

test('page-summaries: lange per KI, kurze wörtlich; unverändert ohne KI; geändert neu', async () => {
  answerSummaries();
  const first = await runSummaries(BOOK);
  assert.equal(first.status, 'done', first.error || '');
  assert.equal(first.result.summarized, 3);
  assert.equal(summariesCalls().length, 1, 'beide langen Abschnitte in einem Call');
  assert.equal(summariesCalls()[0].tier?.effort, 'low', 'Wiedergabe statt Urteil: Effort low je Call');
  const rows = db.prepare('SELECT page_id, inhalt, model FROM page_summaries WHERE book_id = ? ORDER BY page_id').all(BOOK);
  assert.deepEqual(rows.map(r => r.page_id), [930101, 930102, 930103]);
  assert.equal(rows[1].inhalt, 'Ein kurzer Satz.');
  assert.equal(rows[1].model, 'verbatim');
  assert.notEqual(rows[0].model, 'verbatim');

  // Nichts geändert → keine Kandidaten, kein Call.
  ctx.mockAi.reset(); answerSummaries();
  const second = await runSummaries(BOOK);
  assert.equal(second.status, 'done');
  assert.equal(summariesCalls().length, 0);

  // Gespeichert ohne Textänderung → nur Stempel; mit Änderung → neu zusammengefasst.
  db.prepare("UPDATE pages SET updated_at = '2099-01-01T00:00:00.000Z' WHERE page_id IN (930101, 930103)").run();
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = 930103').run(LONG('Mara bleibt doch in Genua.'));
  ctx.mockAi.reset(); answerSummaries();
  const third = await runSummaries(BOOK);
  assert.equal(third.status, 'done');
  assert.equal(third.result.unchanged, 1);
  assert.equal(summariesCalls().length, 1);
  assert.match(summariesCalls()[0].prompt, /bleibt doch/);
  assert.doesNotMatch(summariesCalls()[0].prompt, /kommt am Hafen/);
  db.prepare("UPDATE page_summaries SET updated_at = '2099-01-02T00:00:00.000Z' WHERE book_id = ?").run(BOOK);
});

test('page-summaries: Antwort ohne verwertbare Angabe → Fehler-Key, nichts geschrieben', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(BOOK);
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben'), () => ({ angaben: [{ nr: 99, inhalt: 'falsch' }] }));
  const job = await runSummaries(BOOK);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.summariesInvalid');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM page_summaries WHERE book_id = ? AND model <> ?').get(BOOK, 'verbatim').n, 0);
});

test('page-summaries: abgeschnittener Einzelabschnitt → ein Versuch mit mehr Budget, dann Marker statt Dauerschleife', async () => {
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben') && /Endlos kreist/.test(e.prompt),
    { __raw: { text: '{"angaben": [{"nr": 1, "inhalt": "abge', truncated: true, tokensOut: 4600 } });
  answerSummaries();
  const settings = require('../../lib/app-settings');
  // Provider-Deckel (Stufe light) über dem Budget des Zweitversuchs, Fenster bleibt 60K.
  const CAP_KEY = 'ai.claude.max_tokens_out.tier.light';
  const prevCap = settings.get(CAP_KEY);
  settings.set(CAP_KEY, 30000);
  let job;
  try { job = await runSummaries(BIG); } finally { settings.set(CAP_KEY, prevCap); }
  assert.equal(job.status, 'done', job.error || '');
  const endlos = summariesCalls().filter(e => /Endlos kreist/.test(e.prompt));
  assert.equal(endlos.length, 2, 'ein zweiter Versuch mit mehr Ausgabe-Budget');
  assert.ok(endlos[1].maxTok > endlos[0].maxTok, `Budget wächst (${endlos[0].maxTok} → ${endlos[1].maxTok})`);
  assert.equal(job.result.summarized, 1);
  assert.equal(job.result.failed, 1);
  assert.equal(job.result.remaining, 0, 'der Abschnitt ist erledigt, bis sich sein Text ändert');
  const { summaryMap, listSummaryCandidates, summaryCoverage } = require('../../db/page-summaries');
  assert.deepEqual([...summaryMap(BIG).keys()], [930302], 'der Marker ist keine Angabe');
  assert.deepEqual(listSummaryCandidates(BIG), []);
  assert.equal(summaryCoverage(BIG).pending, 0);

  // Nächster Lauf: kein Call mehr für den abgeschnittenen Abschnitt.
  ctx.mockAi.reset(); answerSummaries();
  const again = await runSummaries(BIG);
  assert.equal(again.status, 'done');
  assert.equal(summariesCalls().length, 0);
});

test('page-summaries: abgeschnittener Sammel-Call wird halbiert, statt jeden Lauf identisch wiederzukommen', async () => {
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben') && /anzahl="2"/.test(e.prompt),
    { __raw: { text: '{"angaben": [{"nr": 1, "inhalt": "abge', truncated: true, tokensOut: 4600 } });
  answerSummaries();
  const job = await runSummaries(HALF);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(summariesCalls().length, 3, 'ein Sammel-Call, dann je Abschnitt einer');
  assert.equal(job.result.summarized, 2);
  assert.equal(job.result.remaining, 0);
  const { summaryMap } = require('../../db/page-summaries');
  assert.deepEqual([...summaryMap(HALF).keys()].sort(), [930401, 930402]);
});

// Prod (Buch 1, 23.12.2026): ein Call über zwei Abschnitte kam mit nur einer Angabe
// zurück; der zweite wartete bis zum nächsten Nachtlauf.
const MISS_BATCH = (e) => e.schemaKeys.includes('angaben') && /anzahl="2"/.test(e.prompt);
const MISS_SECOND = (e) => e.schemaKeys.includes('angaben') && /anzahl="1"/.test(e.prompt) && /steigt in den Bus/.test(e.prompt);

test('page-summaries: im Sammel-Call ausgelassener Abschnitt wird im selben Lauf einzeln nachgefragt', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(MISS);
  ctx.mockAi.on(MISS_BATCH, { angaben: [{ nr: 1, inhalt: 'Pia packt.' }] });
  answerSummaries();
  const job = await runSummaries(MISS);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(summariesCalls().length, 2, 'ein Sammel-Call, dann ein Einzel-Call für den ausgelassenen');
  assert.match(summariesCalls()[1].prompt, /steigt in den Bus/);
  assert.doesNotMatch(summariesCalls()[1].prompt, /packt den Koffer/);
  assert.equal(job.result.summarized, 2);
  assert.equal(job.result.remaining, 0);
  const { summaryMap } = require('../../db/page-summaries');
  assert.deepEqual([...summaryMap(MISS).keys()].sort(), [930801, 930802]);
});

test('page-summaries: bleibt der Einzelversuch leer, endet der Lauf trotzdem und der Abschnitt bleibt offen', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(MISS);
  ctx.mockAi.on(MISS_BATCH, { angaben: [{ nr: 1, inhalt: 'Pia packt.' }] });
  ctx.mockAi.on(MISS_SECOND, { angaben: [] });
  answerSummaries();
  const job = await runSummaries(MISS);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(summariesCalls().length, 2, 'genau ein Nachversuch, keine Schleife');
  assert.equal(job.result.summarized, 1);
  assert.equal(job.result.remaining, 1, 'folgt im nächsten Lauf');
  const { summaryMap, listSummaryCandidates } = require('../../db/page-summaries');
  assert.deepEqual([...summaryMap(MISS).keys()], [930801]);
  assert.deepEqual(listSummaryCandidates(MISS), [930802], 'ohne Marker: der nächste Lauf versucht es wieder');
});

test('page-summaries: leerer Abschnitt bleibt nicht ewig fällig', async () => {
  answerSummaries();
  const job = await runSummaries(EMPTY);
  assert.equal(job.status, 'done', job.error || '');
  const { listSummaryCandidates, summaryCoverage, summaryMap, countSummaries } = require('../../db/page-summaries');
  assert.deepEqual(listSummaryCandidates(EMPTY), [], 'kein Kandidat mehr — sonst jede Nacht ein Lauf');
  assert.deepEqual(summaryCoverage(EMPTY), { total: 1, done: 1, pending: 0 }, 'leer zählt nicht als offen');
  assert.deepEqual([...summaryMap(EMPTY).keys()], [930502]);
  assert.equal(countSummaries(EMPTY), 1);

  // Bekommt der leere Abschnitt Text, ist er wieder fällig.
  db.prepare("UPDATE pages SET body_html = ?, updated_at = '2099-03-01T00:00:00.000Z' WHERE page_id = 930501").run(LONG('Lia giesst den Baum.'));
  assert.deepEqual(listSummaryCandidates(EMPTY), [930501]);
  assert.equal(summaryCoverage(EMPTY).pending, 1);
});

test('page-summaries: JSON-Rest in der Angabe → abgeschnitten; ohne ganzen Satz davor einzeln nachgefragt', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(MISS);
  ctx.mockAi.on(MISS_BATCH, { angaben: [
    { nr: 1, inhalt: "Pia packt.»}]}All in one line is required.-->{" },
    { nr: 2, inhalt: 'Pia steht am»},{' },
  ] });
  ctx.mockAi.on(MISS_SECOND, { angaben: [{ nr: 1, inhalt: 'Pia fährt ab.' }] });
  const job = await runSummaries(MISS);
  assert.equal(job.status, 'done', job.error);
  assert.equal(summariesCalls().length, 2, 'nur der unbrauchbare Abschnitt wird nachgefragt');
  assert.deepEqual(db.prepare('SELECT page_id, inhalt FROM page_summaries WHERE book_id = ? ORDER BY page_id').all(MISS),
    [{ page_id: 930801, inhalt: 'Pia packt.' }, { page_id: 930802, inhalt: 'Pia fährt ab.' }]);
});

test('page-summaries: Speichern während des KI-Calls → Angabe gilt als veraltet', async () => {
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben'), () => {
    // Der User speichert, während das Modell noch zusammenfasst.
    db.prepare("UPDATE pages SET body_html = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE page_id = 930601")
      .run(LONG('Tom bleibt doch.'));
    return { angaben: [{ nr: 1, inhalt: 'Tom fährt los.' }] };
  });
  const job = await runSummaries(RACE);
  assert.equal(job.status, 'done', job.error || '');
  const { listSummaryCandidates, summaryMap } = require('../../db/page-summaries');
  assert.equal(summaryMap(RACE).get(930601)?.stale, true, 'die Angabe beschreibt den alten Text');
  assert.deepEqual(listSummaryCandidates(RACE), [930601], 'der nächste Lauf fasst neu zusammen');
});

test('Index-Frische: Inhaltsangaben zählen nicht doppelt zu ihren Abschnitten', () => {
  const { countChangedSince } = require('../../db/semantic-chunks');
  // RACE: Abschnitt und Angabe (Stand 2026-01-01, Abschnitt seither erneut gespeichert)
  // liegen beide nach dem Stichtag.
  const since = '2025-06-01T00:00:00.000Z';
  const both = countChangedSince(RACE, since, U, ['page', 'summary']);
  assert.equal(both.page, 1);
  assert.equal(both.summary, 0, 'eine Angabe ändert sich nur mit ihrem Abschnitt — der zählt schon');
  assert.equal(countChangedSince(RACE, since, U, ['summary']).summary, 1, 'ohne Abschnitte zählt sie selbst');
});

test('page-summaries: ein Lauf je Buch, auch über User hinweg', () => {
  const { activeSummariesJobId, summariesRunningPrecheck } = require('../../routes/jobs/page-summaries');
  const other = ctx.shared.createJob('page-summaries', WIDE, 'bob@example.com', 'job.label.pageSummaries', null, String(WIDE));
  try {
    assert.equal(activeSummariesJobId(WIDE), other);
    assert.deepEqual(summariesRunningPrecheck(WIDE, U), { status: 409, error_code: 'SUMMARIES_RUNNING' });
    assert.equal(summariesRunningPrecheck(WIDE, 'bob@example.com'), null, 'eigener Lauf: die Dedup von startBookJob antwortet');
    assert.equal(activeSummariesJobId(HALF), null);
  } finally {
    ctx.shared.completeJob(other, {});
  }
});

test('list_chapters: inhalt-Tupel, veraltet markiert, fehlende im Hinweis; chapter_id = Teilbaum', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(BOOK);
  const ins = db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
                          VALUES (?, ?, 's', ?, 'm', ?, ?)`);
  ins.run(930101, BOOK, 'Mara kommt in Genua an.', '2099-02-01T00:00:00.000Z', '2099-02-01T00:00:00.000Z');
  ins.run(930103, BOOK, 'Mara reist ab.', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z'); // Text danach gespeichert

  const r = await call('list_chapters', { inhalt: true });
  assert.match(r.page_format, /inhalt/);
  const pages = r.chapters.flatMap(c => c.pages);
  assert.deepEqual(pages.map(p => p[3]), ['Mara kommt in Genua an.', null, '(veraltet) Mara reist ab.']);
  assert.match(r.hint, /1 Abschnitt\(e\) ohne Inhaltsangabe/);
  assert.match(r.hint, /veraltet/);

  const sub = await call('list_chapters', { chapter_id: 93012 });
  assert.deepEqual(sub.chapters.map(c => c.chapter_name), ['Teil Zwei']);
  assert.equal(sub.pages_in_scope, 1);

  const plain = await call('list_chapters');
  assert.equal(plain.chapters[0].pages[0].length, 3, 'ohne inhalt bleibt das Tupel dreistellig');

  const foreign = await call('list_chapters', { chapter_id: 93021 });
  assert.ok(foreign.error, 'fremdes Kapitel → Scope-Fehler');
});

test('list_chapters mit inhalt: ein grosses Kapitel wird über next_offset geblättert, nicht hart gekürzt', async () => {
  const ins = db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
                          VALUES (?, ?, 's', ?, 'm', '2099-02-01T00:00:00.000Z', '2099-02-01T00:00:00.000Z')`);
  for (let i = 0; i < 40; i++) ins.run(930701 + i, WIDE, `Am Tag ${i + 1} geschieht etwas Bestimmtes, das hier in einem ganzen Satz festgehalten wird.`);
  const seen = [];
  let offset = 0;
  for (let guard = 0; guard < 50; guard++) {
    const r = await TOOLS.list_chapters({ inhalt: true, offset }, { bookId: WIDE, userEmail: U, inputBudgetChars: 100000, resultCapChars: 2500 });
    assert.ok(!r.truncated && !r._truncated, 'keine harte Kürzung');
    for (const c of r.chapters) for (const p of c.pages) {
      assert.match(p[3], /^Am Tag \d+ geschieht etwas Bestimmtes, das hier in einem ganzen Satz festgehalten wird\.$/);
      seen.push(p[0]);
    }
    if (r.next_offset == null) break;
    offset = r.next_offset;
  }
  assert.deepEqual(seen, Array.from({ length: 40 }, (_, i) => 930701 + i));
});

test('search_similar: Treffer über eine veraltete Inhaltsangabe trägt «(veraltet)»', async () => {
  const embed = require('../../lib/embed');
  const retrieval = require('../../lib/semantic-retrieval');
  const orig = { isEnabled: embed.isEnabled, semanticQuery: retrieval.semanticQuery, indexState: retrieval.indexState };
  embed.isEnabled = () => true;
  retrieval.indexState = () => ({ ready: true, lastIndexedAt: null });
  retrieval.semanticQuery = async () => [
    { kind: 'summary', entity_id: 930101, chunk_ix: 0, text: 'Mara kommt in Genua an.', score: 0.5, semScore: 0.5 },
    { kind: 'summary', entity_id: 930103, chunk_ix: 0, text: 'Mara reist ab.', score: 0.4, semScore: 0.4 },
  ];
  try {
    db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(BOOK);
    const ins = db.prepare(`INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
                            VALUES (?, ?, 's', ?, 'm', ?, ?)`);
    ins.run(930101, BOOK, 'Mara kommt in Genua an.', '2099-12-01T00:00:00.000Z', '2099-12-01T00:00:00.000Z');
    ins.run(930103, BOOK, 'Mara reist ab.', '2000-01-01T00:00:00.000Z', '2000-01-01T00:00:00.000Z');
    const r = await call('search_similar', { query: 'Genua', kinds: ['summary'] });
    const byId = new Map(r.results.map(x => [x.entity_id, x]));
    assert.doesNotMatch(byId.get(930101).snippet, /veraltet/);
    assert.match(byId.get(930103).snippet, /^\(veraltet\) /);
  } finally {
    Object.assign(embed, { isEnabled: orig.isEnabled });
    Object.assign(retrieval, { semanticQuery: orig.semanticQuery, indexState: orig.indexState });
  }
});

test('list_chapters/search_passages mit zeitraum: nur datierte Abschnitte im Bereich, Rückblicke dazu', async () => {
  db.prepare(`INSERT INTO tagebuch_rueckblicke (book_id, user_email, zeitraum, result_json, model, entry_count, created_at)
              VALUES (?, ?, '2005-03', ?, 'm', 2, '2099-01-01T00:00:00.000Z')`)
    .run(DIARY, U, JSON.stringify({ themen: [{ label: 'Telefon', belege: ['2005-03-02'] }], zusammenfassung: 'Ein Monat mit Telefonsorgen.' }));

  const r = await call('list_chapters', { zeitraum: '2005-03' }, DIARY);
  assert.equal(r.zeitraum, '2005-03-01..2005-03-31');
  assert.deepEqual(r.chapters.flatMap(c => c.pages.map(p => p[1])), ['2005-03-02', '2005-03-20']);
  assert.equal(r.rueckblicke.length, 1);
  assert.deepEqual(r.rueckblicke[0].themen, ['Telefon']);

  const s = await call('search_passages', { pattern: 'Handy', zeitraum: '2005-03' }, DIARY);
  const hitPages = new Set((s.results || s.matches || []).map(h => h.page_id));
  assert.ok(hitPages.has(930201));
  assert.ok(!hitPages.has(930203), 'Juli liegt ausserhalb');

  const bad = await call('list_chapters', { zeitraum: 'März' }, DIARY);
  assert.equal(bad.errorKey, 'chat.toolError.invalidParam');
  // Buch ohne datierte Abschnitte: volles Ergebnis, ausdrücklich ungefiltert.
  const undated = await call('list_chapters', { zeitraum: '2005' }, BOOK);
  assert.match(undated.zeitraum_ignoriert, /nicht nach Zeitraum gefiltert/);
  assert.equal(undated.zeitraum, undefined);
  assert.ok(undated.chapters.flatMap(c => c.pages).length > 0);
  const found = await call('search_passages', { pattern: 'Mara', zeitraum: '2005' }, BOOK);
  assert.match(found.zeitraum_ignoriert, /nicht nach Zeitraum gefiltert/);
  assert.deepEqual(found.results, (await call('search_passages', { pattern: 'Mara' }, BOOK)).results);
  assert.ok(found.results.length > 0);
  // Auch der frühe Ausstieg (Kapitel ohne Abschnitte) sagt, dass zeitraum nicht wirkte.
  const embed = require('../../lib/embed');
  const { isEnabled } = embed;
  embed.isEnabled = () => true;
  db.prepare("INSERT INTO chapters (chapter_id, book_id, chapter_name, position) VALUES (93019, ?, 'Leer', 9)").run(BOOK);
  try {
    const leer = await call('search_similar', { query: 'Mara', chapter_id: 93019, zeitraum: '2005' }, BOOK);
    assert.equal(leer.count, 0);
    assert.match(leer.zeitraum_ignoriert, /nicht nach Zeitraum gefiltert/);
  } finally {
    embed.isEnabled = isEnabled;
    db.prepare('DELETE FROM chapters WHERE chapter_id = 93019').run();
  }
});

test('search_passages: 0 Treffer einer Wortfolge → Hinweis, breiter zu suchen; Einzelwort ohne Hinweis', async () => {
  // Zu enges Muster (Wortfolge mit Platzhaltern): nichts gefunden heisst nicht «kommt nicht vor».
  const narrow = await call('search_passages', { pattern: '(Mara|Lena) (kommt|kam)[^.]{0,20}(Zug|Bahn)', regex: true });
  assert.equal(narrow.results.length, 0);
  assert.match(narrow.hint, /breiter/);
  assert.match(narrow.hint, /search_similar/);
  const lit = await call('search_passages', { pattern: 'Mara reist nach Rom' });
  assert.equal(lit.results.length, 0);
  assert.match(lit.hint, /breiter/);
  // Einzelwort ohne Treffer: kein Hinweis — da gibt es nichts Breiteres.
  const single = await call('search_passages', { pattern: 'Zeppelin' });
  assert.equal(single.results.length, 0);
  assert.equal(single.hint, undefined);
  // Werkzeug nicht angeboten → nicht genannt.
  const off = await TOOLS.search_passages({ pattern: 'Mara reist nach Rom' },
    { bookId: BOOK, userEmail: U, inputBudgetChars: 100000, offeredTools: new Set(['search_passages']) });
  assert.doesNotMatch(off.hint, /search_similar/);
});

test('get_location_profile: Abschnitte per Namensscan; list_world_facts: page_id aus seite', async () => {
  db.prepare(`INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (?, 'loc_genua', 'Genua (Italien)', ?, '2026-01-01T00:00:00.000Z')`).run(BOOK, U);
  const r = await call('get_location_profile', { loc_id: 'loc_genua' });
  assert.equal(r.total_abschnitte, 2);
  assert.deepEqual(r.abschnitte.map(a => a.page_name), ['Ankunft', 'Abschied']);
  assert.ok(r.abschnitte[0].count >= 1);

  db.prepare(`INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, seite_label, sort_order, user_email, updated_at)
              VALUES (?, 'ort', 'Genua', 'Genua hat einen Hafen.', 'Ankunft', 0, ?, '2026-01-01T00:00:00.000Z')`).run(BOOK, U);
  const f = await call('list_world_facts');
  assert.equal(f.fakten[0].page_id, 930101);
});

test('page-summaries: transienter Connect-Timeout beim ersten Call → Job wiederholt und wird fertig', async () => {
  db.prepare('DELETE FROM page_summaries WHERE book_id = ?').run(CONN);
  let failures = 0;
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben'), (e) => {
    failures++;
    if (failures === 1) {
      // Exakte Prod-Form (lib/ai/claude.js fetch-catch → providerError):
      const inner = Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' });
      const fetchErr = Object.assign(new TypeError('fetch failed'), { cause: inner });
      throw Object.assign(new Error('job.error.aiRequestFailed'), {
        cause: fetchErr,
        i18nParams: { provider: 'Claude', detail: 'fetch failed – UND_ERR_CONNECT_TIMEOUT' },
      });
    }
    const nrs = [...e.prompt.matchAll(/nr="(\d+)"/g)].map(m => Number(m[1]));
    return { angaben: nrs.map(nr => ({ nr, inhalt: `Angabe ${nr}: Bahnhof` })) };
  });
  const job = await runSummaries(CONN);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(failures, 2, 'genau ein zweiter Versuch nach dem transienten Connect-Fehler');
  assert.equal(job.result.summarized, 1);
  assert.ok(db.prepare('SELECT inhalt FROM page_summaries WHERE page_id = ?').get(930901).inhalt.includes('Bahnhof'));
});

test('Hilfsfunktionen: Bündelung, Antwort-Prüfung, Namensformen, Wortgrenzen', () => {
  const { batchSections, parseAngaben } = require('../../routes/jobs/page-summaries');
  const sec = (n, len) => ({ id: n, text: 'x'.repeat(len) });
  assert.deepEqual(batchSections([sec(1, 10), sec(2, 10), sec(3, 10)], { maxSections: 2 }).map(b => b.map(s => s.id)), [[1, 2], [3]]);
  assert.deepEqual(batchSections([sec(1, 30), sec(2, 30)], { maxChars: 50 }).map(b => b.length), [1, 1]);
  const angaben = parseAngaben({ angaben: [{ nr: 1, inhalt: '  a  b ' }, { nr: 1, inhalt: 'doppelt' }, { nr: 7, inhalt: 'fremd' }, { nr: 2, inhalt: '' }] },
    [{ nr: 1 }, { nr: 2 }]);
  assert.deepEqual([...angaben], [[1, 'a b']]);

  const { locationNamePatterns, countMentions } = require('../../routes/jobs/chat-tools/location-mentions');
  assert.deepEqual(locationNamePatterns({ name: 'Genua (Italien)', ki_name: 'genua' }, ['La Superba', 'Ge']), ['Genua', 'La Superba']);
  assert.equal(countMentions('Genua, genua! Genuas Hafen. In Genua.', ['Genua']), 3);
});
