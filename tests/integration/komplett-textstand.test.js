'use strict';
// Integration: Textstand der Komplettanalyse (docs/komplett.md «Textstand je Abschnitt»).
//
// Der Volllauf hält je Abschnitt fest, welchen Text er gelesen hat; die Erkennung
// (routes/jobs/komplett/textstand.js#detectTextChanges) vergleicht damit. Ein Fehler in
// eine Richtung ist teuer, in die andere falsch: ein Abschnitt, dessen Extraktion ausfiel
// oder den ein Teil-Lauf nur halb geschrieben hat, darf nie als analysiert gelten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const USER = 'tester@test.dev';
const BOOK_ID = 84;
const db = () => ctx.dbSchema.db;

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
});

const SATZ = 'Anna ging weiter durch das Land. ';
// 3 Kapitel à ~40K Zeichen → Multi-Pass, ein Chunk je Kapitel.
function seedBook({ texts = {}, updated = {} } = {}) {
  ctx.dbSeed.setBook({
    chapters: [1, 2, 3].map(i => ({ id: 2400 + i, book_id: BOOK_ID, name: `Kapitel ${i}` })),
    pages: [1, 2, 3].map(i => ({
      id: 3400 + i, book_id: BOOK_ID, chapter_id: 2400 + i, name: `Seite ${i}`,
      updated_at: updated[3400 + i] || '2026-01-01T00:00:00.000Z',
    })),
    pageBodies: Object.fromEntries([1, 2, 3].map(i =>
      [3400 + i, `<p>${SATZ.repeat(1215)}${texts[3400 + i] || ''}</p>`])),
  });
}

const isP1 = (e) => e.schemaKeys.includes('figuren') && e.schemaKeys.includes('orte') && e.schemaKeys.includes('assignments');
const chapterOf = (e) => (e.prompt.match(/Kapitel «?(Kapitel \d)/) || [])[1];
const fig = (kapitel) => ({
  id: 'fig_anna', name: 'Anna', kurzname: 'Anna', typ: 'protagonist', beschreibung: 'Hauptfigur',
  sozialschicht: 'mitte', praesenz: 'zentral', kapitel: [{ name: kapitel, haeufigkeit: 1 }],
  beziehungen: [], eigenschaften: [], schluesselzitate: [],
});

function registerMocks({ failChapter = null } = {}) {
  if (failChapter) {
    ctx.mockAi.on((e) => isP1(e) && chapterOf(e) === failChapter, { __raw: { text: '{"figuren":[', truncated: true } });
  }
  ctx.mockAi.on(isP1, (e) => {
    const k = chapterOf(e) || 'Kapitel 1';
    return {
      figuren: [fig(k)], orte: [], songs: [], szenen: [],
      fakten: [{ kategorie: 'ort', subjekt: k, seite: k.replace('Kapitel', 'Seite'),
        fakt: `Das Land von ${k} ist ${e.prompt.includes('Clara') ? 'eng' : 'weit'}` }],
      assignments: [{ figur_name: 'Anna', lebensereignisse: [] }],
    };
  });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('figuren'), { figuren: [fig('Kapitel 1')] });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('orte'), { orte: [] });
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung') && e.schemaKeys.includes('probleme'),
    { zusammenfassung: 'Stimmig.', probleme: [], begruendung: '' });
}

async function run(opts = {}) {
  const jobId = ctx.shared.createJob('komplett-analyse', BOOK_ID, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, BOOK_ID, 'Buch', USER, 'claude', opts));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 15000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return job;
}

const detect = () => require('../../routes/jobs/komplett/textstand').detectTextChanges(BOOK_ID, USER);
const ids = (list) => list.map(p => p.id);
const stateRows = () => db().prepare(`SELECT s.page_id, s.text_hash FROM komplett_page_state s
  JOIN pages p ON p.page_id = s.page_id WHERE p.book_id = ? ORDER BY s.page_id`).all(BOOK_ID);

test('Volllauf hält den Textstand fest; nur echter Textwechsel gilt danach als geändert', async () => {
  seedBook();
  registerMocks();
  await run();
  assert.deepEqual(stateRows().map(r => r.page_id), [3401, 3402, 3403]);

  let d = await detect();
  assert.equal(d.basis, 'stand');
  assert.deepEqual(ids(d.changed), []);
  assert.deepEqual(ids(d.unchanged), [3401, 3402, 3403]);

  // Speichern ohne Textänderung (nur Stempel) ist keine Änderung.
  seedBook({ updated: { 3401: '2027-01-01T00:00:00.000Z' } });
  assert.deepEqual(ids((await detect()).changed), []);

  seedBook({ texts: { 3402: 'Bert kam dazu.' } });
  d = await detect();
  assert.deepEqual(ids(d.changed), [3402]);
  assert.ok(d.changedRatio > 0.3 && d.changedRatio < 0.4, `Anteil ${d.changedRatio}`);
});

test('Volllauf verknüpft Welt-Fakten mit ihrem Abschnitt', async () => {
  seedBook();
  registerMocks();
  await run();
  const rows = db().prepare('SELECT f.subjekt, p.page_id FROM world_facts f JOIN world_fact_pages p ON p.fact_id = f.id WHERE f.book_id = ? ORDER BY f.subjekt').all(BOOK_ID);
  assert.deepEqual(rows, [
    { subjekt: 'Kapitel 1', page_id: 3401 }, { subjekt: 'Kapitel 2', page_id: 3402 }, { subjekt: 'Kapitel 3', page_id: 3403 },
  ]);
});

test('ausgefallenes Kapitel gilt nicht als analysiert', async () => {
  seedBook();
  registerMocks({ failChapter: 'Kapitel 2' });
  await run();
  const d = await detect();
  assert.deepEqual(ids(d.changed), [3402]);
  assert.deepEqual(ids(d.unchanged), [3401, 3403]);
});

test('Teil-Lauf rückt den Textstand nicht vor', async () => {
  seedBook();
  registerMocks();
  await run();
  const before = stateRows();
  seedBook({ texts: { 3403: 'Clara kam dazu.' }, updated: { 3403: '2027-01-01T00:00:00.000Z' } });
  await run({ scope: { szenen: false } });
  assert.deepEqual(stateRows(), before);
  assert.deepEqual(ids((await detect()).changed), [3403]);
});

test('Lauf ohne neue Konsolidierung (Checkpoint-HIT) schreibt den Stand ebenfalls', async () => {
  seedBook();
  registerMocks();
  await run();
  db().prepare('DELETE FROM komplett_page_state').run();
  const again = await run();
  assert.equal(again.result.consolidationSkipped, true);
  assert.equal(stateRows().length, 3);
});
