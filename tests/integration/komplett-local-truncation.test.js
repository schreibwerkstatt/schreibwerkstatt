'use strict';
// Integration: Komplettanalyse über einen LOKALEN Provider (openai-compat), Single-Pass
// reisst am Output-Deckel. Erwartet wie beim Cloud-Pfad: Ausweichen auf Multi-Pass
// (kapitelweise Chunks) plus Merker «zu dicht», damit der nächste Lauf den Single-Pass
// gar nicht erst startet — statt den Job mit job.error.aiTruncated zu verlieren.
//
// Grenzen für openai-compat (unten gesetzt: context_window 60000, Deckel 4000): Single-
// Pass bis ~151K Zeichen, nach einem Abriss Chunks à ~75K. Das Testbuch (2 × ~45K) liegt
// damit im Single-Pass und zerfällt im Rückfall in zwei Chunks.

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

function seedBook(bookId) {
  const body = '<p>' + 'Anna ging weiter durch das Land. '.repeat(1365) + '</p>';
  ctx.dbSeed.setBook({
    chapters: [1, 2].map(i => ({ id: 2200 + i, book_id: bookId, name: `Kapitel ${i}` })),
    pages: [1, 2].map(i => ({ id: 3200 + i, book_id: bookId, chapter_id: 2200 + i, name: `Seite ${i}`, updated_at: '2026-01-01' })),
    pageBodies: { 3201: body, 3202: body },
  });
}

const ANNA = {
  id: 'fig_anna', name: 'Anna', kurzname: 'Anna', typ: 'protagonist',
  beschreibung: 'Hauptfigur', sozialschicht: 'mitte', praesenz: 'zentral',
  kapitel: [{ name: 'Kapitel 1', haeufigkeit: 1 }],
  beziehungen: [], eigenschaften: [], schluesselzitate: [],
};

// Antwort auf jedes Schema: Arrays leer, Figuren mit Anna, Freitext gefüllt.
function genericResponse(e) {
  const out = {};
  for (const k of e.schemaKeys) {
    const t = e.schema?.properties?.[k]?.type;
    if (k === 'figuren') out[k] = [ANNA];
    else if (k === 'assignments') out[k] = [{ figur_name: 'Anna', lebensereignisse: [] }];
    else if (t === 'array') out[k] = [];
    else if (t === 'object') out[k] = {};
    else out[k] = 'ok';
  }
  return out;
}

const isSinglePass = (e) => e.jobType === 'komplett-analyse' && e.prompt.includes('in einem Durchgang')
  && e.schemaKeys.includes('figuren') && e.schemaKeys.includes('orte');

async function runJob(bookId) {
  const jobId = ctx.shared.createJob('komplett-analyse', bookId, USER, 'job.label.komplett');
  ctx.shared.enqueueJob(jobId, () => ctx.komplett.runKomplettAnalyseJob(jobId, bookId, 'Buch', USER, 'openai-compat'));
  return waitForJob(ctx.shared, jobId, { timeoutMs: 10000 });
}

test('lokal: Single-Pass reisst am Deckel → Multi-Pass statt Job-Abbruch, Folgelauf startet direkt Multi-Pass', async () => {
  const BOOK_ID = 81;
  seedBook(BOOK_ID);
  ctx.mockAi.on(isSinglePass, { __raw: { text: '{"figuren":[{"id":"fig_anna"', truncated: true } });
  ctx.mockAi.on(() => true, (e) => genericResponse({ ...e, schema: e.schema, schemaKeys: Object.keys(e.schema?.properties || {}) }));

  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  const single = ctx.mockAi.log.filter(isSinglePass);
  assert.equal(single.length, 1, 'genau ein (abgerissener) Single-Pass');
  const chunkCalls = ctx.mockAi.log.filter(e => e.jobType === 'komplett-analyse'
    && /Kapitel «?Kapitel [12]/.test(e.prompt) && !e.prompt.includes('in einem Durchgang'));
  assert.ok(chunkCalls.length >= 2, `Multi-Pass über beide Kapitel, got ${chunkCalls.length}`);

  // Folgelauf: der Merker schickt das Buch direkt in den Multi-Pass.
  ctx.mockAi.reset();
  ctx.mockAi.on(isSinglePass, { __raw: { text: '', truncated: true } });
  ctx.mockAi.on(() => true, (e) => genericResponse({ ...e, schemaKeys: Object.keys(e.schema?.properties || {}) }));
  // Inhalt ändern, damit kein Cache-HIT den Lauf kurzschliesst.
  ctx.dbSeed.setBook({
    chapters: [1, 2].map(i => ({ id: 2200 + i, book_id: BOOK_ID, name: `Kapitel ${i}` })),
    pages: [1, 2].map(i => ({ id: 3200 + i, book_id: BOOK_ID, chapter_id: 2200 + i, name: `Seite ${i}`, updated_at: '2026-02-01' })),
    pageBodies: { 3201: '<p>' + 'Anna lief weiter durch das Land. '.repeat(1365) + '</p>', 3202: '<p>' + 'Anna lief weiter durch das Land. '.repeat(1365) + '</p>' },
  });
  const job2 = await runJob(BOOK_ID);
  assert.equal(job2.status, 'done', `Folgelauf: expected done, got ${job2.status}: ${job2.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 0, 'Folgelauf ohne Single-Pass-Versuch');
});

test('lokal: Merker gilt nur für das Modell, an dem der Single-Pass riss — neues Modell versucht ihn wieder', async () => {
  const BOOK_ID = 82;
  seedBook(BOOK_ID);
  const s = require('../../lib/app-settings');
  s.set('ai.openai-compat.model', 'modell-alt');
  ctx.mockAi.on(isSinglePass, { __raw: { text: '{"figuren":[{"id":"fig_anna"', truncated: true } });
  ctx.mockAi.on(() => true, (e) => genericResponse({ ...e, schemaKeys: Object.keys(e.schema?.properties || {}) }));
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 1, 'erster Lauf: ein abgerissener Single-Pass');

  // Admin stellt ein anderes Analyse-Modell ein: der alte Merker sagt über dieses nichts.
  ctx.mockAi.reset();
  s.set('ai.openai-compat.model', 'modell-neu');
  ctx.mockAi.on(() => true, (e) => genericResponse({ ...e, schemaKeys: Object.keys(e.schema?.properties || {}) }));
  const job2 = await runJob(BOOK_ID);
  assert.equal(job2.status, 'done', `Folgelauf: expected done, got ${job2.status}: ${job2.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 1, 'neues Modell: Single-Pass wird wieder versucht');
});

test('lokal: höherer Output-Deckel lässt den Single-Pass wieder zu, ein niedrigerer nicht', async () => {
  const BOOK_ID = 83;
  seedBook(BOOK_ID);
  const s = require('../../lib/app-settings');
  const respond = () => ctx.mockAi.on(() => true, (e) => genericResponse({ ...e, schemaKeys: Object.keys(e.schema?.properties || {}) }));
  ctx.mockAi.on(isSinglePass, { __raw: { text: '{"figuren":[{"id":"fig_anna"', truncated: true } });
  respond();
  const job = await runJob(BOOK_ID);
  assert.equal(job.status, 'done', `expected done, got ${job.status}: ${job.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 1, 'erster Lauf: ein abgerissener Single-Pass am Deckel 4000');

  // Niedrigerer Deckel: reisst erst recht — der Merker hält das Buch im Multi-Pass.
  ctx.mockAi.reset();
  s.set('ai.openai-compat.komplett.extract_max_tokens', 2000);
  respond();
  const job2 = await runJob(BOOK_ID);
  assert.equal(job2.status, 'done', `Deckel 2000: expected done, got ${job2.status}: ${job2.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 0, 'niedrigerer Deckel: kein Single-Pass-Versuch');

  // Höherer Deckel: der Admin gibt dem Buch mehr Platz — der Single-Pass bekommt ihn.
  ctx.mockAi.reset();
  s.set('ai.openai-compat.max_tokens_out', 8000);
  s.set('ai.openai-compat.komplett.extract_max_tokens', 8000);
  respond();
  const job3 = await runJob(BOOK_ID);
  assert.equal(job3.status, 'done', `Deckel 8000: expected done, got ${job3.status}: ${job3.error || ''}`);
  assert.equal(ctx.mockAi.log.filter(isSinglePass).length, 1, 'höherer Deckel: Single-Pass wird wieder versucht');
});
