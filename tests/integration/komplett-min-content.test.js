'use strict';
// Integration: Mindestinhalt der Komplettanalyse-Extraktion. Liefert das Modell auf einen
// nennenswerten Text (≥ MIN_CONTENT_CHARS) fast nichts — gar keinen Eintrag, ab
// RELATIVE_FROM_CHARS weniger Einträge (Figuren + Orte + Szenen + Fakten) als einen je
// CHARS_PER_ENTRY Zeichen —, ist das keine Aussage über das
// Buch, sondern eine gescheiterte Antwort (Qwen4 im Modellvergleich: «1 Figur, sonst leer»
// auf ~200K Zeichen). Sie darf nicht als Erfolg durchgehen und nicht gecacht werden:
//   - Single-Pass (lokal und Cloud): Job bricht ab, kein '__singlepass__'-Cache.
//   - Multi-Pass: der Chunk fällt aus wie ein abgeschnittener (Teilfehler, kein Cache).
// Legitim leer bleiben kurze Texte und Bücher, die zwar keine Figuren, aber Orte/Fakten
// haben (Sachbuch, Blog, Lyrik).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');

let ctx;
test.before(() => { ctx = bootstrap(); });
test.after(() => { ctx.cleanup(); });

const USER = 'tester@test.dev';

test.beforeEach(() => {
  ctx.mockAi.reset();
  ctx.dbSeed.reset();
  const s = require('../../lib/app-settings');
  s.set('ai.komplett.completeness_passes', 0);
  s.set('ai.komplett.coverage_audit_chapters', 0);
  s.set('ai.komplett.attribute_check', false);
  s.set('ai.komplett.narrative_profile', false);
  s.set('ai.openai-compat.context_window', 60000);
  s.set('ai.openai-compat.max_tokens_out', 4000);
  s.set('ai.openai-compat.komplett.extract_max_tokens', 4000);
});

// 2 Kapitel à ~45K Zeichen: lokal (Fenster 60000) und Cloud Single-Pass.
function seedBook(bookId, repeat = 1365, stamp = '2026-01-01') {
  const body = '<p>' + 'Anna ging weiter durch das Land. '.repeat(repeat) + '</p>';
  ctx.dbSeed.setBook({
    chapters: [1, 2].map(i => ({ id: 2200 + i, book_id: bookId, name: `Kapitel ${i}` })),
    pages: [1, 2].map(i => ({ id: 3200 + i, book_id: bookId, chapter_id: 2200 + i, name: `Seite ${i}`, updated_at: stamp })),
    pageBodies: { 3201: body, 3202: body },
  });
}

const ANNA = {
  id: 'fig_anna', name: 'Anna', kurzname: 'Anna', typ: 'protagonist',
  beschreibung: 'Hauptfigur', sozialschicht: 'mitte', praesenz: 'zentral',
  kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }],
  beziehungen: [], eigenschaften: [], schluesselzitate: [],
};
const ORT = { id: 'ort_1', name: 'Das Land', typ: 'region', beschreibung: 'weit', kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }] };

const keysOf = (e) => Object.keys(e.schema?.properties || {});
const ortN = (n) => Array.from({ length: n }, (_, i) => ({ ...ORT, id: `ort_${i + 1}`, name: `Ort ${i + 1}` }));

// Antwort auf jedes Schema: Arrays leer, optional Anna / `ort` Orte (true = einer).
function response(e, { anna = false, ort = false } = {}) {
  const out = {};
  for (const k of keysOf(e)) {
    const t = e.schema?.properties?.[k]?.type;
    if (k === 'figuren') out[k] = anna ? [ANNA] : [];
    else if (k === 'assignments') out[k] = anna ? [{ figur_name: 'Anna', lebensereignisse: [] }] : [];
    else if (k === 'orte') out[k] = ort === true ? [ORT] : ortN(Number(ort) || 0);
    else if (t === 'array') out[k] = [];
    else if (t === 'object') out[k] = {};
    else out[k] = 'ok';
  }
  return out;
}

const onSchema = (match, opts) => ctx.mockAi.on(match, (e) => response(e, opts));

const isKomplett = (e) => e.jobType === 'komplett-analyse';
const isSinglePassLocal = (e) => isKomplett(e) && e.prompt.includes('in einem Durchgang')
  && keysOf(e).includes('figuren') && keysOf(e).includes('orte');
const isChunk = (n) => (e) => isKomplett(e) && new RegExp(`Kapitel «?Kapitel ${n}`).test(e.prompt)
  && !e.prompt.includes('in einem Durchgang');

async function runJob(bookId, provider = 'openai-compat') {
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, bookId, 'Buch', USER, provider));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
}

const singlePassCacheRows = (bookId) => ctx.dbSchema.db.prepare(
  'SELECT COUNT(*) AS n FROM book_extract_cache WHERE book_id = ?',
).get(bookId).n;

test('lokal Single-Pass: leere Antwort auf ~90K Zeichen → Abbruch, kein Single-Pass-Cache', async () => {
  const BOOK_ID = 91;
  seedBook(BOOK_ID);
  onSchema(() => true);
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'error', `expected error, got ${job.status}`);
  assert.equal(job.error, 'job.error.extractNearlyEmpty');
  assert.equal(singlePassCacheRows(BOOK_ID), 0, 'leere Antwort darf nicht gecacht werden');
});

test('Cloud Single-Pass: leere Antworten aller Pässe auf ~90K Zeichen → Abbruch, kein Cache', async () => {
  const BOOK_ID = 92;
  seedBook(BOOK_ID);
  onSchema(() => true);
  const job = await runJob(BOOK_ID, 'claude');
  assert.equal(job.status, 'error', `expected error, got ${job.status}`);
  assert.equal(job.error, 'job.error.extractNearlyEmpty');
  assert.equal(singlePassCacheRows(BOOK_ID), 0, 'leere Antwort darf nicht gecacht werden');
});

test('lokal Single-Pass: kurzer Text (< Mindestlänge) darf leer sein', async () => {
  const BOOK_ID = 93;
  seedBook(BOOK_ID, 100);
  onSchema(() => true);
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
});

test('lokal Single-Pass: ohne Figuren, aber mit genug Orten (Sachbuch/Blog) → done', async () => {
  const BOOK_ID = 94;
  seedBook(BOOK_ID);
  onSchema(() => true, { ort: 5 });
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
});

test('lokal Single-Pass: eine Figur, sonst leer auf ~106K Zeichen → Abbruch, kein Cache', async () => {
  const BOOK_ID = 96;
  seedBook(BOOK_ID, 1600);
  onSchema(() => true, { anna: true });
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'error', `expected error, got ${job.status}`);
  assert.equal(job.error, 'job.error.extractNearlyEmpty');
  assert.equal(singlePassCacheRows(BOOK_ID), 0, 'fast leere Antwort darf nicht gecacht werden');
});

test('lokal Multi-Pass: leerer Chunk fällt als Teilfehler aus und wird nicht gecacht', async () => {
  const BOOK_ID = 95;
  seedBook(BOOK_ID);
  // Single-Pass reisst → Multi-Pass, je Kapitel ein Chunk.
  ctx.mockAi.on(isSinglePassLocal, { __raw: { text: '{"figuren":[{"id":"fig_anna"', truncated: true } });
  onSchema(isChunk(1));
  onSchema(() => true, { anna: true, ort: true });
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.ok((job.result.warnings || []).some(w => w.key === 'job.warn.chunksTruncated'
    && String(w.params?.chapters).includes('Kapitel 1')), 'Teilfehler-Warnung für Kapitel 1');

  // Folgelauf, gleicher Text: Kapitel 1 wird neu extrahiert (kein Cache), Kapitel 2 kommt aus dem Cache.
  ctx.mockAi.reset();
  onSchema(() => true, { anna: true, ort: true });
  const job2 = await runJob(BOOK_ID);
  assert.equal(job2.status, 'done', `Folgelauf: expected done, got ${job2.status}: ${job2.error || ''}`);
  assert.ok(ctx.mockAi.log.filter(isChunk(1)).length >= 2, 'Kapitel 1: beide Split-Pässe neu');
  assert.equal(ctx.mockAi.log.filter(isChunk(2)).length, 0, 'Kapitel 2: Cache-HIT');
});
