'use strict';
// Unit (Temp-DB): Attribut-Widerspruchs-Detektor (F4) und Verify-Stufe der Kontinuität.
//  - „Auftritt nach dem Tod" auch im SELBEN Kapitel auf einer späteren Seite.
//  - Synthetische Werte (Szenen-Titel) tragen keine Anführungszeichen, die _stelleQuote
//    als Buchzitat läse → der Befund fiele sonst der Zitat-Beleg-Prüfung zum Opfer.
//  - Jeder F4-Befund trägt `_source: 'attr'`; Urteils-Call mit 4000er-Deckel + Effort 'low';
//    fehlgeschlagene Einzel-Urteile werden gemeldet statt still verworfen.
//  - Verify: 4000er-Deckel + Effort 'low', der `grund` eines Verwerfens landet im Log.
//  - Faktencheck-Judge bucht seine Tool-Runden in den Kosten-Bucket `factcheck`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('attribute-check');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';

require('../../db/migrations').runMigrations();
const { db } = require('../../db/connection');
const { seedBook } = require('./_helpers/seed');
const {
  buildAttributeContradictions, runAttributeContradictionCheck, ATTR_SOURCE,
} = require('../../routes/jobs/komplett/pruefung/attribute-check');
const { verifyKontinuitaetProbleme } = require('../../routes/jobs/komplett/pruefung/kontinuitaet-verify');
const { _stelleQuote } = require('../../routes/jobs/komplett/pruefung/beleg-zitat');
const { COST_LABEL } = require('../../routes/jobs/komplett/cost-labels');

const USER = 'attr@example.com';
const NOW = '2026-10-04T10:00:00.000Z';
let seq = 0;

const newBook = () => seedBook(db, { owner: USER });
function addChapter(bookId, name, pos) {
  const id = 71000 + (++seq);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, bookId, name, pos, NOW);
  return id;
}
function addPage(bookId, chapterId, name, pos) {
  const id = 72000 + (++seq);
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, position, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, bookId, chapterId, name, '<p>x</p>', pos, NOW);
  return id;
}
function addFigur(bookId, figId, name) {
  db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(bookId, figId, name, NOW, USER);
  return db.prepare('SELECT id FROM figures WHERE book_id = ? AND fig_id = ?').get(bookId, figId).id;
}
function addDeath(figureId, chapterId, pageId) {
  db.prepare(`INSERT INTO figure_events (figure_id, datum, datum_year, ereignis, subtyp, chapter_id, page_id, datum_unsicher)
              VALUES (?, '1944', 1944, 'stirbt', 'tod', ?, ?, 0)`).run(figureId, chapterId, pageId);
}
function addScene(bookId, figureId, titel, chapterId, pageId) {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO figure_scenes (book_id, user_email, titel, chapter_id, page_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(bookId, USER, titel, chapterId, pageId, NOW);
  db.prepare('INSERT INTO scene_figures (scene_id, figure_id) VALUES (?, ?)').run(lastInsertRowid, figureId);
}

/** Buch mit einem Kapitel, drei Seiten; Marek stirbt auf Seite 2. */
function sameChapterBook() {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const p1 = addPage(bookId, k1, 'S1', 1);
  const p2 = addPage(bookId, k1, 'S2', 2);
  const p3 = addPage(bookId, k1, 'S3', 3);
  const marek = addFigur(bookId, 'fig_m', 'Marek');
  addDeath(marek, k1, p2);
  return { bookId, k1, p1, p2, p3, marek };
}

test('T: Szene auf späterer Seite im selben Kapitel → Kandidat (mit Seitenreihenfolge)', () => {
  const { bookId, k1, p1, p2, p3, marek } = sameChapterBook();
  addScene(bookId, marek, 'Marek im Keller', k1, p1);
  addScene(bookId, marek, 'Marek steht wieder auf', k1, p3);
  const cands = buildAttributeContradictions(bookId, USER, { chapterOrder: [k1], pageOrder: [p1, p2, p3] });
  const tod = cands.find(c => c.attribut === 'Lebendig/tot');
  assert.ok(tod, 'Tod-Kandidat im selben Kapitel');
  assert.match(tod.wertB.wert, /Marek steht wieder auf/);
  assert.match(tod.hinweis, /SELBEN Kapitel/);

  // Ohne Seitenreihenfolge kein Vergleich innerhalb des Kapitels.
  assert.equal(buildAttributeContradictions(bookId, USER, { chapterOrder: [k1] })
    .some(c => c.attribut === 'Lebendig/tot'), false);
});

test('T: Szene nur auf früherer/gleicher Seite im Todeskapitel → kein Kandidat', () => {
  const { bookId, k1, p1, p2, p3, marek } = sameChapterBook();
  addScene(bookId, marek, 'Marek im Keller', k1, p1);
  addScene(bookId, marek, 'Marek stirbt', k1, p2);
  const cands = buildAttributeContradictions(bookId, USER, { chapterOrder: [k1], pageOrder: [p1, p2, p3] });
  assert.equal(cands.some(c => c.attribut === 'Lebendig/tot'), false);
});

test('T: Szenen-Titel mit Anführungszeichen → Wert ohne Zitat-Klammer, _stelleQuote leer', () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  const marek = addFigur(bookId, 'fig_m', 'Marek');
  addDeath(marek, k1, null);
  addScene(bookId, marek, '«Die Rückkehr» und „das Fest"', k2, null);
  const tod = buildAttributeContradictions(bookId, USER, { chapterOrder: [k1, k2] })
    .find(c => c.attribut === 'Lebendig/tot');
  assert.ok(tod);
  assert.doesNotMatch(tod.wertB.wert, /[«»„"“”]/);
  assert.match(tod.wertB.wert, /Die Rückkehr und das Fest/);
  assert.equal(_stelleQuote(`${tod.attribut}: ${tod.wertB.wert} (Kapitel Zwei)`), '');
});

function judgeCtx(bookId, chapterOrder, { reject = false } = {}) {
  const calls = [];
  const logs = { info: [], warn: [] };
  const warnings = [];
  let n = 0;
  return {
    calls, logs, warnings,
    ctx: {
      call: async (...args) => {
        calls.push(args);
        if (reject && n++ === 0) throw new Error('aiTruncated');
        return { widerspruch: true, schwere: 'kritisch', beschreibung: 'Tot und doch da.', empfehlung: 'Prüfen.' };
      },
      prompts: { buildAttributeContradictionJudgePrompt: () => 'p', SCHEMA_ATTR_CONTRADICTION: {} },
      sys: { SYSTEM_KONTINUITAET_BLOCKS: '' },
      jobId: 'no-such-job', tok: { in: 0, out: 0 }, bookName: 'B', bookIdInt: bookId, email: USER,
      log: { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) },
      groupOrder: chapterOrder.map(String), pageContents: [], warnings,
    },
  };
}

function twoChapterDeathBook() {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  const marek = addFigur(bookId, 'fig_m', 'Marek');
  const lena = addFigur(bookId, 'fig_l', 'Lena');
  addDeath(marek, k1, null);
  addDeath(lena, k1, null);
  addScene(bookId, marek, 'Marek kehrt heim', k2, null);
  addScene(bookId, lena, 'Lena tanzt', k2, null);
  return { bookId, k1, k2 };
}

function addFact(bookId, kategorie, subjekt, fakt, chapterId, order) {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO world_facts (book_id, kategorie, subjekt, fakt, sort_order, user_email) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(bookId, kategorie, subjekt, fakt, order, USER);
  if (chapterId != null) db.prepare('INSERT INTO world_fact_chapters (fact_id, chapter_id) VALUES (?, ?)').run(lastInsertRowid, chapterId);
}
const factCands = (bookId) => buildAttributeContradictions(bookId, USER, {}).filter(c => c._priority === 2);

test('B: ähnliche Welt-Fakten in zwei bekannten Kapiteln → Kandidat', () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  addFact(bookId, 'ort', 'Burg', 'Die Burg steht auf dem Nordhügel am Fluss.', k1, 0);
  addFact(bookId, 'ort', 'Burg', 'Die Burg steht auf dem Südhügel am Fluss.', k2, 1);
  const c = factCands(bookId);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].wertA.kapitel, c[0].wertB.kapitel].sort(), ['Eins', 'Zwei']);
});

test('B: ein Fakt ohne Kapitel wird nicht als „verschiedene Kapitel" gepaart', () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  addFact(bookId, 'ort', 'Burg', 'Die Burg steht auf dem Nordhügel am Fluss.', k1, 0);
  addFact(bookId, 'ort', 'Burg', 'Die Burg steht auf dem Südhügel am Fluss.', null, 1);
  assert.equal(factCands(bookId).length, 0);
});

test('runAttributeContradictionCheck: Befund trägt _source=attr; Call mit 4000er-Deckel + Effort low', async () => {
  const { bookId, k1, k2 } = twoChapterDeathBook();
  const { ctx, calls, warnings } = judgeCtx(bookId, [k1, k2]);
  const findings = await runAttributeContradictionCheck(ctx, 97, 98);
  assert.equal(findings.length, 2);
  for (const f of findings) {
    assert.equal(f._source, ATTR_SOURCE);
    assert.equal(f._source, 'attr');
    assert.equal(_stelleQuote(f.stelle_b), '', 'stelle_b ohne Zitat-Klammer');
  }
  const args = calls[0];
  assert.equal(args[8], 4000, 'maxTokens');
  assert.deepEqual(args[10], { label: COST_LABEL.kontinuitaet, effort: 'low' });
  assert.deepEqual(warnings, []);
});

test('runAttributeContradictionCheck: fehlgeschlagenes Urteil → log.warn + Warnung, Rest bleibt', async () => {
  const { bookId, k1, k2 } = twoChapterDeathBook();
  const { ctx, logs, warnings } = judgeCtx(bookId, [k1, k2], { reject: true });
  const findings = await runAttributeContradictionCheck(ctx, 97, 98);
  assert.equal(findings.length, 1);
  assert.equal(logs.warn.length, 1);
  assert.match(logs.warn[0], /1\/2 Urteile fehlgeschlagen/);
  assert.deepEqual(warnings, [{ key: 'job.warn.attributeCheckPartial', params: { failed: 1, total: 2 } }]);
});

test('verifyKontinuitaetProbleme: 4000er-Deckel + Effort low, Grund des Verwerfens im Info-Log', async () => {
  const groups = new Map([['k1', { name: 'Kapitel Eins', pages: [{ id: 5, text: 'Anna ging heim. Es regnete.' }] }]]);
  const calls = [];
  const infos = [];
  const ctx = {
    call: async (...args) => { calls.push(args); return { bestaetigt: false, grund: 'Rückblende,\n kein Widerspruch' }; },
    prompts: { buildKontinuitaetVerifyPrompt: () => 'p', SCHEMA_KONTINUITAET_VERIFY: {} },
    sys: { SYSTEM_KONTINUITAET_BLOCKS: '' },
    jobId: 'no-such-job', tok: { in: 0, out: 0 }, bookName: 'B',
    groups, groupOrder: ['k1'], log: { info: (m) => infos.push(m), warn() {} }, bookIdInt: null,
  };
  const out = await verifyKontinuitaetProbleme(ctx, { zusammenfassung: 'z', probleme: [
    { beschreibung: 'Anna widerspricht sich', kapitel: ['Kapitel Eins'], stelle_a: '«Anna ging heim»', stelle_b: '' },
  ] }, 95, 97);
  assert.equal(out.probleme.length, 0);
  assert.equal(calls[0][8], 4000);
  assert.deepEqual(calls[0][10], { label: COST_LABEL.kontinuitaet, effort: 'low' });
  assert.ok(infos.some(m => /Anna widerspricht sich/.test(m) && /Rückblende, kein Widerspruch/.test(m)), infos.join('\n'));
});

test('_judgeOneFact: jede Tool-Runde landet im Kosten-Bucket factcheck', async () => {
  const { _judgeOneFact } = require('../../routes/jobs/komplett/pruefung/job-faktencheck');
  const { summarizeCostByPhase } = require('../../routes/jobs/shared');
  const tok = { in: 0, out: 0, ms: 0 };
  let turn = 0;
  const stub = async () => (turn++ === 0
    ? { text: '', stopReason: 'pause_turn', rawContentBlocks: [], tokensIn: 100, tokensOut: 10, cacheReadIn: 50, genDurationMs: 1000 }
    : { text: '{"urteil":"korrekt"}', stopReason: 'end_turn', tokensIn: 200, tokensOut: 20, genDurationMs: 2000 });
  const text = await _judgeOneFact(tok, 'prompt', 'system', null, stub);
  assert.equal(text, '{"urteil":"korrekt"}');
  assert.equal(tok.in, 300);
  assert.equal(tok.out, 30);
  assert.equal(tok.ms, 3000);
  const e = tok.byPhase[COST_LABEL.factcheck];
  assert.ok(e, 'Bucket factcheck vorhanden');
  assert.equal(e.calls, 2);
  assert.equal(e.tokensIn, 300);
  assert.equal(e.cacheReadIn, 50);
  const sum = summarizeCostByPhase(tok);
  assert.deepEqual(sum.phases.map(p => p.phase), ['factcheck']);
});

test('Stelle nennt das Kapitel einmal, auch wenn sein Name schon mit «Kapitel» beginnt; Abschnitte gehen mit', async () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Kapitel 5: Lotte', 1);
  const k2 = addChapter(bookId, 'Heimkehr', 2);
  const [p1, p2] = [addPage(bookId, k1, 'S1', 1), addPage(bookId, k2, 'S2', 2)];
  addFact(bookId, 'figur', 'Lotte', 'Lotte hat blonde, wilde Haare.', k1, 0);
  addFact(bookId, 'figur', 'Lotte', 'Lotte hat blonde, glatte Haare.', k2, 1);
  const [f1, f2] = db.prepare('SELECT id FROM world_facts WHERE book_id = ? ORDER BY sort_order').pluck().all(bookId);
  const link = db.prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (?, ?)');
  link.run(f1, p1); link.run(f2, p2);
  const { ctx } = judgeCtx(bookId, [k1, k2]);
  const [f] = await runAttributeContradictionCheck(ctx, 97, 98);
  assert.match(f.stelle_a, / \(Kapitel 5: Lotte\)$/);
  assert.match(f.stelle_b, / \(Kapitel «?Heimkehr»?\)$/);
  assert.equal(_stelleQuote(f.stelle_b), '');
  assert.deepEqual([f.page_a_id, f.page_b_id], [p1, p2]);
});

test('T: der Befund trägt die Abschnitte von Tod und Szene', async () => {
  const { bookId, k1, p1, p2, p3, marek } = sameChapterBook();
  addScene(bookId, marek, 'Marek steht wieder auf', k1, p3);
  const { ctx } = judgeCtx(bookId, [k1]);
  ctx.pageContents = [p1, p2, p3].map(id => ({ id }));
  const [f] = await runAttributeContradictionCheck(ctx, 97, 98);
  assert.deepEqual([f.page_a_id, f.page_b_id], [p2, p3]);
});

test('Speichern: der mitgegebene Abschnitt eines F4-Befunds wird Sprungziel, der eines anderen nicht', () => {
  const { saveKontinuitaetResult } = require('../../routes/jobs/komplett/pruefung/kontinuitaet-save');
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const p1 = addPage(bookId, k1, 'S1', 1);
  const problem = (o) => ({ schwere: 'niedrig', typ: 'figur', beschreibung: 'b', stelle_a: 'Lotte: glatt', stelle_b: '', empfehlung: '', figuren: [], kapitel: ['Eins'], page_a_id: p1, ...o });
  const log = { info() {}, warn() {} };
  const pageContents = [{ id: p1, title: 'S1', chapter: 'Eins', chapter_id: k1, text: 'x' }];
  const anker = () => db.prepare('SELECT page_a_id FROM continuity_issues WHERE book_id = ? AND missing_since IS NULL ORDER BY check_id DESC LIMIT 1').pluck().get(bookId);
  const save = (p) => saveKontinuitaetResult(bookId, USER, { zusammenfassung: 'z', probleme: [p] }, {}, { Eins: k1 }, 'claude', log, { pageContents });
  save(problem({ _source: ATTR_SOURCE }));
  assert.equal(anker(), p1);
  save(problem({ stelle_a: 'Völlig andere Angabe hier', page_a_id: 999999 }));
  assert.equal(anker(), null);
  save(problem({ stelle_a: 'Dritte Stelle ohne Bezug dazu', _source: ATTR_SOURCE, page_a_id: 999999 }));
  assert.equal(anker(), null, 'ein nicht geladener Abschnitt ist kein Ziel');
});

test('Welt-Fakt mit mehreren Belegen: Sprungziel ist der erste Abschnitt in Lesereihenfolge, nicht die kleinste ID', async () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  const [spaet, frueh, p3] = [addPage(bookId, k1, 'S2', 2), addPage(bookId, k1, 'S1', 1), addPage(bookId, k2, 'S3', 3)];
  addFact(bookId, 'figur', 'Lotte', 'Lotte hat blonde, wilde Haare.', k1, 0);
  addFact(bookId, 'figur', 'Lotte', 'Lotte hat blonde, glatte Haare.', k2, 1);
  const [f1, f2] = db.prepare('SELECT id FROM world_facts WHERE book_id = ? ORDER BY sort_order').pluck().all(bookId);
  const link = db.prepare('INSERT INTO world_fact_pages (fact_id, page_id) VALUES (?, ?)');
  link.run(f1, spaet); link.run(f1, frueh); link.run(f2, p3);
  const { ctx } = judgeCtx(bookId, [k1, k2]);
  ctx.pageContents = [frueh, spaet, p3].map(id => ({ id }));
  const [f] = await runAttributeContradictionCheck(ctx, 97, 98);
  assert.deepEqual([f.page_a_id, f.page_b_id], [frueh, p3]);
});

test('Speichern: ist nur eine Stelle verankert, bleibt jedes Kapitel einmal und in der Reihenfolge A, B', () => {
  const { saveKontinuitaetResult } = require('../../routes/jobs/komplett/pruefung/kontinuitaet-save');
  const log = { info() {}, warn() {} };
  for (const seite of ['a', 'b']) {
    const bookId = newBook();
    const k = [addChapter(bookId, 'Eins', 1), addChapter(bookId, 'Zwei', 2)];
    const p = [addPage(bookId, k[0], 'S1', 1), addPage(bookId, k[1], 'S2', 2)];
    const pageContents = p.map((id, i) => ({ id, title: `S${i + 1}`, chapter: ['Eins', 'Zwei'][i], chapter_id: k[i], text: 'x' }));
    const problem = { _source: ATTR_SOURCE, schwere: 'niedrig', typ: 'zeitlinie', beschreibung: 'b', empfehlung: '', figuren: [],
      stelle_a: 'Geburtsjahr: 1950 (Kapitel Eins)', stelle_b: 'Geburtsjahr: 1960 (Kapitel Zwei)', kapitel: ['Eins', 'Zwei'],
      page_a_id: seite === 'a' ? p[0] : null, page_b_id: seite === 'b' ? p[1] : null };
    saveKontinuitaetResult(bookId, USER, { zusammenfassung: 'z', probleme: [problem] }, {}, { Eins: k[0], Zwei: k[1] }, 'claude', log, { pageContents });
    const ids = db.prepare(`SELECT c.chapter_id FROM continuity_issue_chapters c JOIN continuity_issues i ON i.id = c.issue_id
      WHERE i.book_id = ? ORDER BY c.sort_order`).pluck().all(bookId);
    assert.deepEqual(ids, k, `nur Stelle ${seite.toUpperCase()} verankert`);
  }
});

test('B: Subjekt in Schreibvariante ß/ss ist dasselbe; gleicher Fakt in Variante ist kein Widerspruch', () => {
  const bookId = newBook();
  const k1 = addChapter(bookId, 'Eins', 1);
  const k2 = addChapter(bookId, 'Zwei', 2);
  addFact(bookId, 'ort', 'Schloßhof', 'Der Platz liegt nördlich am Fluss.', k1, 0);
  addFact(bookId, 'ort', 'Schlosshof', 'Der Platz liegt südlich am Fluss.', k2, 1);
  addFact(bookId, 'ort', 'Turm', 'Der Turm steht an der Hauptstraße.', k1, 2);
  addFact(bookId, 'ort', 'Turm', 'Der Turm steht an der Hauptstrasse.', k2, 3);
  assert.deepEqual(factCands(bookId).map(c => c.entity), ['Schloßhof']);
});

test('_stelleQuote: Kapitelname in Schreibvariante ß/ss ist kein Beleg', () => {
  assert.equal(_stelleQuote('«Auf der langen Straße»', { kapitel: ['Auf der langen Strasse'] }), '');
});
