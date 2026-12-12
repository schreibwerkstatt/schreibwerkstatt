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
const call = (name, input = {}, bookId = BOOK) => TOOLS[name](input, { bookId, userEmail: U, inputBudgetChars: 100000 });

const LONG = (s) => `<p>${(s + ' ').repeat(40)}</p>`; // > 400 Zeichen → KI-Pfad

function seed() {
  ctx.dbSeed.setBook({
    books: [{ id: BOOK, name: 'Roman' }, { id: DIARY, name: 'Tagebuch' }, { id: BIG, name: 'Lang' }],
    chapters: [
      { id: 93011, book_id: BOOK, name: 'Teil Eins', position: 0 },
      { id: 93012, book_id: BOOK, name: 'Teil Zwei', position: 1 },
      { id: 93021, book_id: DIARY, name: '2005', position: 0 },
      { id: 93031, book_id: BIG, name: 'Alles', position: 0 },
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

test('page-summaries: abgeschnittener Call kostet nur seinen Batch, der Rest läuft weiter', async () => {
  ctx.mockAi.on((e) => e.schemaKeys.includes('angaben') && /Endlos kreist/.test(e.prompt),
    { __raw: { text: '{"angaben": [{"nr": 1, "inhalt": "abge', truncated: true, tokensOut: 4600 } });
  answerSummaries();
  const job = await runSummaries(BIG);
  assert.equal(job.status, 'done', job.error || '');
  assert.equal(summariesCalls().length, 2, 'ein Call je Abschnitt');
  assert.equal(job.result.summarized, 1);
  assert.equal(job.result.remaining, 1, 'der abgeschnittene Abschnitt bleibt Kandidat');
  const rows = db.prepare('SELECT page_id FROM page_summaries WHERE book_id = ?').all(BIG);
  assert.deepEqual(rows.map(r => r.page_id), [930302]);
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
  const undated = await call('list_chapters', { zeitraum: '2005' }, BOOK);
  assert.equal(undated.errorKey, 'chat.toolError.noDatedPages');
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
