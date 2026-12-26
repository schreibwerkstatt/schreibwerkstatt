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
const { seedBook } = require('./_helpers/db-seed');

let ctx;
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
async function seedWithText() {
  const s = seedBook({ id: ++bookSeq, user: OWNER, role: 'editor', page: true, now: NOW });
  const contentStore = require('../../lib/content-store');
  await contentStore.savePage(s.pageId, { html: '<p>Ein Satz mit Inhalt.</p>' }, { userEmail: OWNER }).catch(() => {});
  return { ...s, contentStore };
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
  const p = makeProfile({ coverSpec: { ...defaultConfig().coverSpec, paperBulkMmPer1000: 100 } });
  require('../../db/book-publication').setInteriorPageCount(bookId, 120);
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

test('Leseprobe: Satz wie Probeseiten (ohne Apparat), Umfang im Result, keine Seitenzahl ins Buch', async () => {
  const { bookId } = await seedWithText();
  const p = makeProfile();
  let seen;
  stub.interior = async (args) => {
    seen = args;
    args.meta.totalPages = 3; args.meta.interiorPageCount = 3;
    return Buffer.from('%PDF-lp');
  };
  stub.validate = async () => ({ available: false });
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, leseprobe: { unit: 'normseiten', n: 30 }, userEmail: OWNER });
  const j = shared.jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  assert.equal(seen.sample, true, 'Renderer bekommt partial → kein Cover/Verzeichnis/Anhang');
  assert.equal(seen.scope, 'book');
  assert.equal(j.result.sample, false);
  assert.equal(j.result.leseprobe.unit, 'normseiten');
  assert.equal(j.result.leseprobe.pages, 1);
  assert.match(j.result.filename, /-leseprobe\.pdf$/);
  assert.equal(j.result.pagesCounted, false);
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

test('veraPDF läuft im selben Satz-Slot wie der Satz', async () => {
  const { bookId } = await seedWithText();
  const { renderSlotState } = require('../../lib/pdf-render-slot');
  const p = makeProfile({ pdfa: { ...require('../../lib/pdf-export-defaults').defaultConfig().pdfa, standard: 'pdfa' } });
  stub.interior = async () => Buffer.from('%PDF-body');
  let slotDuringValidate = null;
  stub.validate = async () => { slotDuringValidate = renderSlotState().active; return { available: true, passed: true }; };
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  assert.equal(shared.jobs.get(id).status, 'done', shared.jobs.get(id).error);
  assert.equal(slotDuringValidate, 1, 'veraPDF lief ausserhalb des Slots');
  assert.equal(renderSlotState().active, 0, 'Slot nach dem Job freigegeben');
});

test('renderWarnings: isbnInvalid aus meta durchgereicht', async () => {
  const { bookId } = await seedWithText();
  const p = makeProfile();
  stub.interior = async ({ meta }) => { meta.isbnInvalid = '978-3-16-148410-1'; return Buffer.from('%PDF-body'); };
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  const id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  const j = shared.jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.result.renderWarnings.isbnInvalid, '978-3-16-148410-1');
  assert.equal(job.renderWarningsFromMeta({}).isbnInvalid, null);
  assert.equal(job.renderWarningsFromMeta({ isbnInvalid: '' }).isbnInvalid, '');
  // Kopf-/Fusszeile ins Endformat geklemmt (lib/pdf-render/chrome.js).
  assert.equal(job.renderWarningsFromMeta({}).headerFooterClamped, false);
  assert.equal(job.renderWarningsFromMeta({ headerFooterClamped: true }).headerFooterClamped, true);
  assert.deepEqual(job.renderWarningsFromMeta({}).headerFooterTruncated, []);
  assert.deepEqual(job.renderWarningsFromMeta({ headerFooterTruncated: ['Titel'] }).headerFooterTruncated, ['Titel']);
});

// Umschlag-Rücken buchweit: Seitenzahl + Rückentitel kommen aus book_publication.
test('Umschlag: Seitenzahl + Rückentitel aus book_publication, Profilwert zählt nicht', async () => {
  const { bookId } = await seedWithText();
  const bp = require('../../db/book-publication');
  const { defaultConfig } = require('../../lib/pdf-export-defaults');
  const p = makeProfile({ coverSpec: { ...defaultConfig().coverSpec, pageCount: 999, spineText: 'Profil', paperBulkMmPer1000: 100 } });
  let seen;
  stub.cover = async (args) => { seen = args.profile.config.coverSpec; return Buffer.from('%PDF-cover'); };
  // Ohne gezählte Seitenzahl am Buch: Fehler, auch wenn das Profil eine trägt.
  let id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, target: 'cover', userEmail: OWNER });
  assert.equal(shared.jobs.get(id).status, 'error');
  assert.equal(shared.jobs.get(id).error, 'job.error.coverSpecRequired');
  bp.patchMeta(bookId, { interior_page_count: 240, spine_text: 'Rücken B' });
  id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, target: 'cover', userEmail: OWNER });
  assert.equal(shared.jobs.get(id).status, 'done', shared.jobs.get(id).error);
  assert.equal(seen.pageCount, 240);
  assert.equal(seen.spineText, 'Rücken B');
});

test('Innenteil: gezählte Seitenzahl landet in book_publication — nicht bei Probe, Kapitel, Viewer', async () => {
  const { bookId, chapterId } = await seedWithText();
  const bp = require('../../db/book-publication');
  const p = makeProfile();
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  stub.interior = async ({ meta }) => { meta.totalPages = 51; meta.interiorPageCount = 50; return Buffer.from('%PDF-body'); };
  let id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, sample: true, userEmail: OWNER });
  assert.equal(bp.getMeta(bookId).interior_page_count, null, 'Probeseiten zählen nicht');
  id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'chapter', entityId: chapterId, profileId: p.id, userEmail: OWNER });
  assert.equal(bp.getMeta(bookId).interior_page_count, null, 'Kapitel-Export zählt nicht');
  require('../../db/book-access').grantAccess(bookId, OWNER, 'viewer', OWNER);
  id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  assert.equal(bp.getMeta(bookId).interior_page_count, null, 'Viewer schreibt nicht');
  require('../../db/book-access').grantAccess(bookId, OWNER, 'editor', OWNER);
  id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  const j = shared.jobs.get(id);
  assert.equal(j.status, 'done', j.error);
  assert.equal(j.result.pagesCounted, true);
  assert.equal(bp.getMeta(bookId).interior_page_count, 50);
  // Unveränderter Re-Export: kein erneutes «gezählt».
  id = newJob(bookId);
  await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
  assert.equal(shared.jobs.get(id).result.pagesCounted, false);
});

test('Innenteil: ungültige ISBN mit Impressum-Barcode → renderWarnings.isbnInvalid', async () => {
  const pub = require('../../db/book-publication');
  stub.interior = async () => Buffer.from('%PDF-body');
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  const run = async (isbn, extras = {}) => {
    const { bookId } = await seedWithText();
    pub.patchMeta(bookId, { isbn });
    const { defaultConfig } = require('../../lib/pdf-export-defaults');
    const p = makeProfile({ extras: { ...defaultConfig().extras, ...extras } });
    const id = newJob(bookId);
    await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: p.id, userEmail: OWNER });
    const j = shared.jobs.get(id);
    assert.equal(j.status, 'done', j.error);
    return j.result.renderWarnings.isbnInvalid;
  };
  assert.equal(await run('978-3-16-148410-1', { barcode: true }), '978-3-16-148410-1');
  assert.equal(await run('978-3-16-148410-0', { barcode: true }), null);
  assert.equal(await run('978-3-16-148410-1', { barcode: false }), null);
  // Ohne ISBN steht keine ISBN-Zeile im Impressum — kein Befund.
  assert.equal(await run('', { barcode: true }), null);
});

// Die gezählte Seitenzahl gilt nur für die Satz-Einstellungen, mit denen sie
// gezählt wurde: ein Umschlag mit anderem Profil hätte sonst still den falschen
// Rücken.
test('Umschlag: Seitenzahl aus anderen Satz-Einstellungen → Befund, sonst nicht', async () => {
  const { bookId } = await seedWithText();
  const bp = require('../../db/book-publication');
  const { defaultConfig } = require('../../lib/pdf-export-defaults');
  const d = defaultConfig();
  const coverSpec = { ...d.coverSpec, paperBulkMmPer1000: 60 };
  const small = makeProfile({ coverSpec, layout: { ...d.layout, pageSize: 'A5' } });
  const large = makeProfile({ coverSpec, layout: { ...d.layout, pageSize: 'A4' } });
  // Gleicher Satz, nur Farbe, Kopfzeile und Umschlag anders.
  const sameSet = makeProfile({
    coverSpec: { ...coverSpec, backgroundColor: '#112233' },
    layout: { ...d.layout, pageSize: 'A5', headerCenter: 'Anders' },
    font: { ...d.font, heading: { ...d.font.heading, color: '#ff0000' } },
  });
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  stub.interior = async ({ meta }) => { meta.totalPages = 90; meta.interiorPageCount = 90; return Buffer.from('%PDF-body'); };
  stub.cover = async () => Buffer.from('%PDF-cover');
  const run = async (profile, target) => {
    const id = newJob(bookId);
    await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: profile.id, target, userEmail: OWNER });
    const j = shared.jobs.get(id);
    assert.equal(j.status, 'done', j.error);
    return j.result.renderWarnings.pageCountOtherSetup;
  };
  await run(small, 'interior');
  assert.equal(await run(small, 'cover'), null);
  assert.equal(await run(sameSet, 'cover'), null, 'gleicher Satz');
  assert.equal(await run(large, 'cover'), 90, 'anderes Format');
  // Von Hand gesetzt: keine Herkunft, kein Befund.
  bp.patchMeta(bookId, { interior_page_count: 120 });
  assert.equal(await run(large, 'cover'), null);
  // Gleiche Zahl, anderes Profil gezählt: die Herkunft zieht trotzdem mit.
  await run(small, 'interior');
  await run(large, 'interior');
  assert.equal(await run(large, 'cover'), null);
  // Ein anderes Feld speichern lässt die Herkunft stehen.
  bp.patchMeta(bookId, { subtitle: 'Neu' });
  assert.equal(await run(small, 'cover'), 90);
});

// Der Umschlag einer Fassung rechnet mit deren eingefrorener Seitenzahl — also
// auch mit den Satz-Einstellungen von damals, nicht mit denen des heutigen Buchs.
test('Umschlag einer Fassung: Herkunft der Seitenzahl aus der Fassung', async () => {
  const { bookId } = await seedWithText();
  const snapshots = require('../../db/book-snapshots');
  const { buildSnapshotPayload, insertPayload, sameAsBaseline } = require('../../routes/snapshots/payload');
  const d = require('../../lib/pdf-export-defaults').defaultConfig();
  const coverSpec = { ...d.coverSpec, paperBulkMmPer1000: 60 };
  const small = makeProfile({ coverSpec, layout: { ...d.layout, pageSize: 'A5' } });
  const large = makeProfile({ coverSpec, layout: { ...d.layout, pageSize: 'A4' } });
  stub.validate = async () => ({ available: false, reason: 'disabled' });
  stub.interior = async ({ meta }) => { meta.totalPages = 90; meta.interiorPageCount = 90; return Buffer.from('%PDF-body'); };
  stub.cover = async () => Buffer.from('%PDF-cover');
  const run = async (profile, target, snapshotId = null) => {
    const id = newJob(bookId);
    await job.runPdfExportJob(id, { scope: 'book', entityId: bookId, profileId: profile.id, target, snapshotId, userEmail: OWNER });
    const j = shared.jobs.get(id);
    assert.equal(j.status, 'done', j.error);
    return j.result.renderWarnings.pageCountOtherSetup;
  };
  const req = { session: { user: { email: OWNER } } };
  await run(small, 'interior');
  const snap = insertPayload(bookId, await buildSnapshotPayload(bookId, req), { kind: 'manual', label: 'F', userEmail: OWNER });
  await run(large, 'interior');
  assert.equal(await run(small, 'cover', snap.id), null, 'Fassung wurde mit diesem Satz gezählt');
  assert.equal(await run(large, 'cover', snap.id), 90, 'Fassung wurde anders gezählt');
  // Die Herkunft ist kein wiederherstellbarer Stand: sie macht keine neue Fassung nötig.
  assert.equal(sameAsBaseline(bookId, await buildSnapshotPayload(bookId, req), { scope: 'state' }), true);
  // Fassungen ohne festgehaltene Herkunft: keine Aussage.
  const { db } = require('../../db/schema');
  const pub = JSON.parse(snapshots.getSnapshot(bookId, snap.id).publication_json);
  delete pub.interiorPageSetup;
  db.prepare('UPDATE book_snapshots SET publication_json = ? WHERE id = ?').run(JSON.stringify(pub), snap.id);
  assert.equal(await run(large, 'cover', snap.id), null);
});
