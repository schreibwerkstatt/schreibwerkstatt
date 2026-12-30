'use strict';
// Komplettanalyse: was die Wiederaufnahme und den Delta-Cache gültig macht — und
// was bewusst NICHT in deren Signatur gehört (docs/komplett.md, Pflicht-Invarianten):
//   - «Checkpoint-Resume nur bei `bookPagesSig`-Match — verhindert stale Extraktion
//     nach Edit». Gegenstück zu «Checkpoint-Recovery» in komplett.test.js (dort
//     passt der Seitenstand, hier wurde nach dem Checkpoint editiert).
//   - «Der Lauf-Umfang gehört NICHT in die Cache-Signatur — läge er in
//     bookPagesSig/cacheVersion, verwürfe jedes Umschalten den Delta-Cache.»
//   - «Der Katalog-Anker steht im User-Turn und nicht in der Cache-Signatur —
//     sonst machte er jeden zweiten Lauf zum MISS.»

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { buildBookPagesSig } = require('../../routes/jobs/komplett/buch-signatur');

const EMAIL = 'tester@test.dev';
let ctx;
const komplettLog = () => ctx.mockAi.log.filter(e => e.jobType === 'komplett-analyse');
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  // Wie komplett.test.js: Zusatz-Pässe aus, damit die Call-Zahlen den Kernpfad messen.
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
  // Rückfrage bei gleichem Rufnamen AUS («Anna» steht hier in jedem Kapitel):
  // ein Call mehr, eigener Test in komplett-namensvettern.test.js.
  s.set('ai.komplett.entity_match_judge', false);
});

async function runKomplett(bookId, opts) {
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, EMAIL, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () =>
    ctx.komplett.runKomplettAnalyseJob(jobId, bookId, 'Buch', EMAIL, 'claude', opts));
  const job = await waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  return job;
}

// ── Multi-Pass-Buch (3 Kapitel à ~40K Zeichen, je ein Chunk) ─────────────────
const BODY = '<p>' + 'Anna ging weiter durch das Land. '.repeat(1215) + '</p>';
function seedMultiChapterBook(bookId, { touched = null } = {}) {
  const chapters = [], pages = [], pageBodies = {};
  for (let i = 0; i < 3; i++) {
    const cid = 2000 + i, pid = 3000 + i;
    chapters.push({ id: cid, book_id: bookId, name: `Kapitel ${i + 1}` });
    pages.push({ id: pid, book_id: bookId, chapter_id: cid, name: `Seite ${i + 1}`,
      updated_at: pid === touched ? '2026-02-15' : '2026-01-01' });
    pageBodies[pid] = BODY;
  }
  ctx.dbSeed.setBook({ chapters, pages, pageBodies });
}

function extraktionResponseFor(chapterName) {
  return {
    figuren: [{
      id: 'fig_anna', name: 'Anna', kurzname: 'Anna', typ: 'protagonist',
      beschreibung: 'Hauptfigur', sozialschicht: 'mitte', praesenz: 'zentral',
      kapitel: [{ name: chapterName, haeufigkeit: 1 }],
      beziehungen: [], eigenschaften: [], schluesselzitate: [],
    }],
    orte: [{
      id: 'ort_land', name: 'Land', typ: 'natur', beschreibung: 'weit',
      kapitel: [{ name: chapterName, haeufigkeit: 1 }], figuren_namen: ['Anna'],
    }],
    fakten: [],
    szenen: [{
      seite: 'Seite', kapitel: chapterName, titel: 'Anna unterwegs',
      wertung: 'mittel', kommentar: 'k', figuren_namen: ['Anna'], orte_namen: ['Land'],
    }],
    assignments: [{ figur_name: 'Anna', lebensereignisse: [] }],
  };
}

const isP1Chunk = (e) => e.schemaKeys.includes('figuren') && e.schemaKeys.includes('orte') && e.schemaKeys.includes('assignments');

function mockMultiPass() {
  ctx.mockAi.on(isP1Chunk, ({ prompt }) => {
    const m = prompt.match(/Kapitel \d+/);
    return extraktionResponseFor(m ? m[0] : 'Kapitel');
  });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('figuren'),
    { figuren: [{ id: 'fig_anna', name: 'Anna', kurzname: 'Anna', typ: 'protagonist', beschreibung: '', sozialschicht: 'mitte', praesenz: 'zentral', kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }], beziehungen: [], eigenschaften: [], schluesselzitate: [] }] });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('orte'),
    { orte: [{ id: 'ort_land', name: 'Land', typ: 'natur', beschreibung: '', kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }], figuren_namen: ['Anna'] }] });
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung') && e.schemaKeys.includes('probleme'),
    { zusammenfassung: 'Stimmig.', probleme: [] });
}

// cacheVersion wie job-komplett.js (Herleitung: komplett.test.js «Checkpoint-Recovery»).
async function currentCacheVersion(bookId) {
  const prompts = await ctx.shared.getPrompts();
  const _s = require('../../lib/app-settings');
  const { extractCacheBase } = require('../../routes/jobs/komplett/signatures');
  const sys = await ctx.shared.getBookPrompts(bookId, EMAIL);
  const completenessPasses = Math.max(0, Math.min(3, parseInt(_s.get('ai.komplett.completeness_passes'), 10) || 0));
  const extractCapChars = Math.max(0, parseInt(_s.get('ai.komplett.extract_single_pass_cap'), 10) || 0);
  const sceneBackfillEnabled = _s.get('ai.komplett.scene_backfill') !== false;
  const sceneBackfillMinChars = Math.max(500, parseInt(_s.get('ai.komplett.scene_backfill_min_chars'), 10) || 3000);
  const singlePassAug = `:esp${extractCapChars}:sb${sceneBackfillEnabled ? 1 : 0}:sbm${sceneBackfillMinChars}`;
  const base = extractCacheBase({ provider: 'claude', tier: {}, sys, extractVersion: prompts.KOMPLETT_EXTRACT_VERSION || '' });
  return `${base}:cp${completenessPasses}${singlePassAug}`;
}

test('Checkpoint-Resume: Abschnitt nach dem Checkpoint editiert → Checkpoint verworfen, Phase 1 läuft neu', async () => {
  const BOOK_ID = 162;
  seedMultiChapterBook(BOOK_ID);

  // Checkpoint, der zum Stand VOR dem Edit passt (alle Seiten 2026-01-01). Er trägt
  // eine Figur, die die echte Extraktion nie liefert — landet sie im Katalog, wurde
  // stale resumed.
  const cacheVersion = await currentCacheVersion(BOOK_ID);
  const pageMeta = [0, 1, 2].map(i => ({ id: 3000 + i, updated_at: '2026-01-01', chapter_id: 2000 + i, chapter: `Kapitel ${i + 1}` }));
  const sigBeforeEdit = buildBookPagesSig(pageMeta, ctx.dbSchema.getBookSettings(BOOK_ID, EMAIL), cacheVersion);
  const veraltet = (k) => ({ kapitel: k, figuren: [{ id: 'fig_v', name: 'Veraltet', kurzname: 'Veraltet', typ: 'nebenfigur', praesenz: 'punktuell', kapitel: [{ name: k, haeufigkeit: 1 }], beziehungen: [] }] });
  ctx.dbSchema.saveCheckpoint('komplett-analyse', BOOK_ID, EMAIL, {
    phase: 'p1_full_done',
    bookPagesSig: sigBeforeEdit,
    chapterFiguren: ['Kapitel 1', 'Kapitel 2', 'Kapitel 3'].map(veraltet),
    chapterOrte: ['Kapitel 1', 'Kapitel 2', 'Kapitel 3'].map(k => ({ kapitel: k, orte: [] })),
    chapterFakten: ['Kapitel 1', 'Kapitel 2', 'Kapitel 3'].map(k => ({ kapitel: k, fakten: [] })),
    chapterSzenen: ['Kapitel 1', 'Kapitel 2', 'Kapitel 3'].map(k => ({ kapitel: k, szenen: [] })),
    chapterAssignments: ['Kapitel 1', 'Kapitel 2', 'Kapitel 3'].map(k => ({ kapitel: k, assignments: [] })),
    tokIn: 5000, tokOut: 1000, tokMs: 0,
  });

  // Der Autor editiert Kapitel 2, danach startet der Lauf.
  seedMultiChapterBook(BOOK_ID, { touched: 3001 });
  mockMultiPass();

  const job = await runKomplett(BOOK_ID);
  // Voller Lauf: 3 P1-Chunks + P2 + P3 (ohne den Edit-Gate wären es nur P2 + P3).
  assert.equal(komplettLog().filter(isP1Chunk).length, 3, 'Phase 1 läuft für alle Chunks neu');
  assert.equal(komplettLog().length, 5, `expected 5 AI calls, got ${komplettLog().length}`);
  assert.equal(job.result.figCount, 1);
  const names = ctx.dbSchema.db.prepare('SELECT name FROM figures WHERE book_id = ? AND user_email = ?')
    .all(BOOK_ID, EMAIL).map(r => r.name);
  assert.deepEqual(names, ['Anna'], 'keine Figur aus dem veralteten Checkpoint im Katalog');
  assert.equal(ctx.dbSchema.loadCheckpoint('komplett-analyse', BOOK_ID, EMAIL), null, 'Checkpoint weg');
});

test('Katalog-Anker: steht im User-Turn des neu extrahierten Chunks, nicht in der Signatur der übrigen', async () => {
  const BOOK_ID = 163;
  seedMultiChapterBook(BOOK_ID);
  mockMultiPass();

  // Lauf 1: noch kein Katalog → kein Anker; füllt den Chunk-Cache.
  await runKomplett(BOOK_ID);
  const run1 = komplettLog().length;
  assert.equal(komplettLog().filter(isP1Chunk).length, 3);
  assert.ok(komplettLog().filter(isP1Chunk).every(e => !/K\d+: Anna/.test(e.prompt)), 'erster Lauf ohne Anker');
  const anna = ctx.dbSchema.db.prepare(`SELECT id FROM figures WHERE book_id = ? AND user_email = ? AND name = 'Anna'`)
    .get(BOOK_ID, EMAIL);
  assert.ok(anna, 'Anna im Katalog');

  // Lauf 2: Katalog existiert → Anker. Ein Abschnitt editiert; den Konsolidierungs-
  // Marker löschen, damit P2/P3 laufen (gemessen wird nur die Extraktion).
  seedMultiChapterBook(BOOK_ID, { touched: 3001 });
  ctx.dbSchema.deleteCheckpoint('komplett-consolidation', BOOK_ID, EMAIL);
  await runKomplett(BOOK_ID);
  const run2Chunks = komplettLog().slice(run1).filter(isP1Chunk);
  // Stünde der Anker in der Signatur, wären alle drei Chunks ein MISS.
  assert.equal(run2Chunks.length, 1, `nur der editierte Chunk re-extrahiert, got ${run2Chunks.length}`);
  const ankerLine = `K${anna.id}: Anna`;
  assert.ok(run2Chunks[0].prompt.includes(ankerLine), 'Anker im User-Turn');
  assert.ok(!run2Chunks[0].system.includes(ankerLine), 'Anker nicht im (gecachten) System-Block');
});

// ── Single-Pass-Buch: Lauf-Umfang ────────────────────────────────────────────
function seedTinyBook(bookId) {
  ctx.dbSeed.setBook({
    chapters: [{ id: 1100, book_id: bookId, name: 'Kapitel Eins' }],
    pages: [{ id: 1200, book_id: bookId, chapter_id: 1100, name: 'Seite Eins', updated_at: '2026-01-01' }],
    pageBodies: { 1200: '<p>' + 'Anna ging in den Wald. Es war kalt. '.repeat(40) + '</p>' },
  });
}

function mockSinglePass() {
  const fig = (id, name, typ) => ({ id, name, kurzname: name, typ, beschreibung: '', sozialschicht: 'mitte', praesenz: 'zentral', kapitel: [{ name: 'Kapitel Eins', haeufigkeit: 1 }], eigenschaften: [], schluesselzitate: [] });
  ctx.mockAi.on((e) => e.schemaKeys.includes('figuren') && !e.schemaKeys.includes('assignments') && !e.schemaKeys.includes('orte'),
    { figuren: [fig('fig_1', 'Anna', 'protagonist'), fig('fig_2', 'Bert', 'nebenfigur')] });
  ctx.mockAi.on((e) => e.schemaKeys.includes('orte') && e.schemaKeys.includes('szenen') && !e.schemaKeys.includes('figuren'),
    { orte: [{ id: 'ort_1', name: 'Wald', typ: 'natur', beschreibung: 'kalt', kapitel: [{ name: 'Kapitel Eins', haeufigkeit: 1 }], figuren_namen: ['Anna'] }],
      songs: [],
      szenen: [{ seite: 'Seite Eins', kapitel: 'Kapitel Eins', titel: 'Anna im Wald', wertung: 'mittel', kommentar: 'k', figuren_namen: ['Anna'], orte_refs: ['ort_1'] }] });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('fakten'),
    { fakten: [{ kategorie: 'wetter', subjekt: 'Wald', fakt: 'kalt', seite: 'Seite Eins' }] });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('assignments'),
    { assignments: [{ figur_name: 'Anna', lebensereignisse: [] }] });
  ctx.mockAi.on((e) => e.schemaKeys.length === 1 && e.schemaKeys.includes('beziehungen'),
    { beziehungen: [{ von: 'fig_1', zu: 'fig_2', typ: 'freund', machtverhaltnis: 0, beschreibung: 'x', belege: [] }] });
  ctx.mockAi.on((e) => e.schemaKeys.includes('zusammenfassung') && e.schemaKeys.includes('probleme'),
    { zusammenfassung: 'Stimmig.', probleme: [] });
}

test('Lauf-Umfang nicht in der Cache-Signatur: Teil-Lauf → Voll-Lauf → Teil-Lauf, Extraktion nur einmal', async () => {
  const BOOK_ID = 164;
  seedTinyBook(BOOK_ID);
  mockSinglePass();
  const TEIL = { scope: { songs: false, kontinuitaet: false, erzaehlprofil: false } };

  const job1 = await runKomplett(BOOK_ID, TEIL);
  assert.equal(job1.passMode, 'single');
  const run1 = komplettLog().length;
  assert.equal(run1, 5, `Lauf 1 extrahiert (A1+B+C+E+A2), got ${run1}`);

  // Voll-Lauf: anderer Umfang, gleicher Text → Phase-1-Cache-HIT.
  const job2 = await runKomplett(BOOK_ID);
  assert.equal(komplettLog().length - run1, 0, `Umfang-Wechsel darf den Delta-Cache nicht verwerfen, got ${komplettLog().length - run1} Calls`);
  assert.equal(job2.result.skippedSteps, undefined, 'Lauf 2 ist wirklich ein Voll-Lauf');

  // Und zurück: wieder Teil-Lauf, wieder HIT.
  await runKomplett(BOOK_ID, TEIL);
  assert.equal(komplettLog().length - run1, 0, 'auch der Wechsel zurück trifft den Cache');
});
