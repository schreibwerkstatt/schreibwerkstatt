'use strict';
// Integration test: Job-Result des PDF-Exports (runPdfExportJob) mit
// gestubbtem Satz/Validator — prueft, was beim Frontend ankommt:
//   - Umschlag: `meta` geht an renderCoverBuffer, Klappentext-Befunde landen
//     in renderWarnings; `signal` wird durchgereicht
//   - Innenteil: missingImages/missingGlyphs + interiorPageCount im Result
//   - veraPDF-Pruefung ohne Ergebnis → pdfa.checkFailed + checkReason,
//     passed:null (nicht «nicht konform», nicht «kein Validator»)
//   - unerwarteter Fehler → generischer Key job.error.pdfRenderFailed,
//     i18n-Fehler bleiben unveraendert
//   - Satz-Slot: hoechstens ein Satz gleichzeitig, Warten ist abbrechbar

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let db;
const OWNER = 'autor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

// Stubs VOR dem ersten require von routes/jobs/pdf-export.
const stub = { cover: null, interior: null, validate: null };
function stubModule(rel, exportsObj) {
  const file = require.resolve(path.join('../../', rel));
  const real = require(file);
  require.cache[file].exports = { ...real, ...exportsObj };
}

let job;
let shared;

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  stubModule('lib/pdf-cover-render', { renderCoverBuffer: (args) => stub.cover(args) });
  stubModule('lib/pdf-render', { renderPdfBuffer: (args) => stub.interior(args) });
  stubModule('lib/pdfa-validate', { validatePdfa: (buf, opts) => stub.validate(buf, opts) });
  job = require('../../routes/jobs/pdf-export');
  shared = require('../../routes/jobs/shared');
});
test.after(() => {
  job?.pdfResults.clear();
  ctx.cleanup();
});

let bookSeq = 9300;
function seedBook() {
  const bookId = ++bookSeq;
  const { grantAccess } = require('../../db/book-access');
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Testbuch', ?, ?)").run(bookId, NOW, NOW);
  grantAccess(bookId, OWNER, 'editor', OWNER);
  const chapterId = db.prepare(
    `INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, 'Kapitel 1', 0, ?)`
  ).run(bookId, NOW).lastInsertRowid;
  const contentStore = require('../../lib/content-store');
  return { bookId, chapterId, contentStore };
}

async function seedWithText() {
  const s = seedBook();
  const pageId = db.prepare(
    `INSERT INTO pages (book_id, page_name, chapter_id, position, updated_at) VALUES (?, 'Seite 1', ?, 0, ?)`
  ).run(s.bookId, s.chapterId, NOW).lastInsertRowid;
  await s.contentStore.savePage(pageId, { html: '<p>Ein Satz mit Inhalt.</p>' }, { userEmail: OWNER }).catch(() => {});
  return { ...s, pageId };
}

function makeProfile(configPatch = {}) {
  const { createPdfExportProfile } = require('../../db/schema');
  const { defaultConfig } = require('../../lib/pdf-export-defaults');
  const cfg = defaultConfig();
  Object.assign(cfg, configPatch);
  return createPdfExportProfile(0, OWNER, `P${Math.random()}`, cfg);
}

function newJob(bookId) {
  const id = shared.createJob('pdf-export', bookId, OWNER, 'job.label.pdfExportProfile', { profile: 'x' }, `t:${Math.random()}`);
  shared.jobAbortControllers.set(id, new AbortController());
  return id;
}

test('Umschlag: meta + signal an renderCoverBuffer, Klappentext-Befunde im Result', async () => {
  const { bookId } = await seedWithText();
  const { defaultConfig } = require('../../lib/pdf-export-defaults');
  const p = makeProfile({ coverSpec: { ...defaultConfig().coverSpec, pageCount: 120, paperBulkMmPer1000: 100 } });
  let seen;
  stub.cover = async (args) => {
    seen = args;
    if (args.meta) { args.meta.blurbShrunkPt = 8.5; args.meta.blurbTruncated = true; }
    return Buffer.from('%PDF-cover');
  };
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, target: 'cover', userEmail: OWNER });
  const j = shared.jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  assert.ok(seen.meta && typeof seen.meta === 'object', 'meta fehlt');
  assert.ok(seen.signal, 'signal fehlt');
  assert.ok('lang' in seen);
  assert.equal(j.result.renderWarnings.blurbShrunkPt, 8.5);
  assert.equal(j.result.renderWarnings.blurbTruncated, true);
});

test('Innenteil: missingImages/missingGlyphs/interiorPageCount + veraPDF checkFailed im Result', async () => {
  const { bookId } = await seedWithText();
  const p = makeProfile({ pdfa: { ...require('../../lib/pdf-export-defaults').defaultConfig().pdfa, standard: 'pdfa' } });
  stub.interior = async ({ meta }) => {
    meta.totalPages = 12; meta.interiorPageCount = 10;
    meta.missingImages = 2; meta.missingGlyphs = ['ĩ'];
    return Buffer.from('%PDF-body');
  };
  stub.validate = async () => ({ available: true, checkFailed: true, reason: 'timeout' });
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  const j = shared.jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  const r = j.result;
  assert.equal(r.renderWarnings.missingImages, 2);
  assert.deepEqual(r.renderWarnings.missingGlyphs, ['ĩ']);
  assert.equal(r.interiorPages, 12);
  assert.equal(r.interiorPageCount, 10);
  assert.equal(r.pdfa.checkFailed, true);
  assert.equal(r.pdfa.checkReason, 'timeout');
  assert.equal(r.pdfa.passed, null);
});

test('unerwarteter Fehler → job.error.pdfRenderFailed, i18n-Fehler bleibt', async () => {
  const { bookId } = await seedWithText();
  const p = makeProfile();
  stub.interior = async () => { throw new TypeError("Cannot read properties of undefined (reading 'x')"); };
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  assert.equal(shared.jobs.get(id).error, 'job.error.pdfRenderFailed');

  stub.interior = async () => {
    const e = new Error('job.error.fontUnavailable'); e.i18nParams = { family: 'Lora' }; throw e;
  };
  const id2 = newJob(bookId);
  await job.runPdfExportJob(id2, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  assert.equal(shared.jobs.get(id2).error, 'job.error.fontUnavailable');
  assert.deepEqual(shared.jobs.get(id2).errorParams, { family: 'Lora' });
});

test('renderWarningsFromMeta: neue Felder mit Defaults', () => {
  const w = job.renderWarningsFromMeta({});
  assert.equal(w.missingImages, 0);
  assert.deepEqual(w.missingGlyphs, []);
  assert.equal(w.blurbShrunkPt, null);
  assert.equal(w.blurbTruncated, false);
});

test('Satz-Slot: ein Satz zur Zeit, Wartender bricht per Signal ab', async () => {
  let release;
  const order = [];
  const a = job.withRenderSlot(null, () => new Promise(r => { order.push('a-start'); release = r; }));
  const ctrl = new AbortController();
  const b = job.withRenderSlot(ctrl.signal, async () => { order.push('b-start'); });
  const c = job.withRenderSlot(null, async () => { order.push('c-start'); });
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(order, ['a-start']);
  ctrl.abort();
  await assert.rejects(b, { name: 'AbortError' });
  release();
  await a; await c;
  assert.deepEqual(order, ['a-start', 'c-start']);
});
