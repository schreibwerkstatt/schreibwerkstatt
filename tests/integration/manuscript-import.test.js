'use strict';
// Integration: Manuskript-Import (routes/jobs/manuscript-import.js) gegen eine
// echte DB. Geprueft wird die Reihenfolge im Buch (book_order), nicht nur die
// Zerlegung: Kapitel- und Abschnittspositionen zaehlen in verschiedenen
// Buckets, eine Rekonstruktion daraus stellt ein Vorwort hinter Kapitel 1.

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

const { bootstrap } = require('./_helpers/setup');

const OWNER = 'autor@test.dev';
let ctx, contentStore, shared, mi;

test.before(() => {
  ctx = bootstrap();
  contentStore = require('../../lib/content-store');
  shared = ctx.shared;
  mi = require('../../routes/jobs/manuscript-import');
});
test.after(() => ctx.cleanup());
test.beforeEach(() => ctx.dbSeed.reset());

async function makeOdt(body) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml',
    `<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text>${body}</office:text></office:body></office:document-content>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
const h = (lvl, t) => `<text:h text:outline-level="${lvl}">${t}</text:h>`;
const p = (t) => `<text:p>${t}</text:p>`;

async function runImport(buffer, opts) {
  const jobId = shared.createJob('manuscript-import', 0, OWNER, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  mi.manuscriptBuffers.put(jobId, { buffer, userEmail: OWNER, filename: 'buch.odt' });
  await mi.runManuscriptImportJob(jobId, { userEmail: OWNER, mode: 'new-book', bookName: 'Import', ...opts });
  return shared.jobs.get(jobId);
}

// Lesereihenfolge aus book_order, kompakt.
async function readingOrder(bookId) {
  const out = await contentStore.bookOutline(bookId, { session: { user: { email: OWNER } } });
  return out.map(n => `${n.type === 'chapter' ? 'K' : 'A'}${n.depth}:${n.name}`);
}

test('Reihenfolge: Vorwort vor Kapitel 1, Kapiteleinleitung vor dem Unterkapitel', async () => {
  const odt = await makeOdt([
    p('Vorwort-Text'),
    h(1, 'Teil A'), p('Intro A'),
    h(2, 'Kap A1'), p('Text A1'),
    h(1, 'Teil B'), p('Text B'),
  ].join(''));
  const job = await runImport(odt, { headingMap: { h1: 'chapter', h2: 'subchapter' } });
  assert.equal(job.status, 'done', job.error || '');
  assert.deepEqual(await readingOrder(job.result.bookId), [
    'A0:Abschnitt 1',
    'K1:Teil A', 'A1:Teil A',
    'K2:Kap A1', 'A2:Kap A1',
    'K1:Teil B', 'A1:Teil B',
  ]);
});

test('Abbruch zentral: completeJob nach cancelJob endet als «cancelled», nicht «done»', () => {
  const jobId = shared.createJob('manuscript-import', 0, OWNER, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  shared.jobs.get(jobId).status = 'running';
  assert.equal(shared.cancelJob(jobId, OWNER), true);
  shared.completeJob(jobId, { ok: true });
  const job = shared.jobs.get(jobId);
  assert.equal(job.status, 'cancelled');
  assert.ok(job.result == null, "kein Ergebnis");
});

test('Abbruch Manuskript-Import: Job «cancelled», das angelegte Buch ist wieder weg', async () => {
  const before = (await contentStore.listBooks({ session: { user: { email: OWNER } } })).length;
  const odt = await makeOdt([h(1, 'Teil A'), p('Text A'), h(1, 'Teil B'), p('Text B')].join(''));
  const jobId = shared.createJob('manuscript-import', 0, OWNER, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  shared.jobs.get(jobId).status = 'running';
  shared.cancelJob(jobId, OWNER);   // Abbruch, bevor der Worker anlegt
  mi.manuscriptBuffers.put(jobId, { buffer: odt, userEmail: OWNER, filename: 'buch.odt' });
  await mi.runManuscriptImportJob(jobId, { userEmail: OWNER, mode: 'new-book', bookName: 'Abbruch' });
  assert.equal(shared.jobs.get(jobId).status, 'cancelled');
  const after = await contentStore.listBooks({ session: { user: { email: OWNER } } });
  assert.equal(after.length, before);
  assert.ok(!after.some(b => b.name === 'Abbruch'));
});

test('Import-Puffer: ein in der Warteschlange abgebrochener Job blockiert den naechsten Upload nicht', () => {
  const jobId = shared.createJob('manuscript-import', 0, OWNER, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  mi.manuscriptBuffers.put(jobId, { buffer: Buffer.from('x'), userEmail: OWNER, filename: 'a.odt' });
  assert.equal(mi.manuscriptBuffers.admissionError(OWNER, 1), 'IMPORT_PENDING');
  shared.cancelJob(jobId, OWNER);   // queued → sofort terminal, Worker startet nie
  assert.equal(mi.manuscriptBuffers.admissionError(OWNER, 1), null);
  assert.equal(mi.manuscriptBuffers.has(jobId), false);
});

// ── Standardnamen in Buchsprache, Vorschau, Doppel-Schutz, Rueckbau ────────

const EN = 'en-autor@test.dev';
function enUser() {
  const { db } = require('../../db/connection');
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(EN);
  db.prepare("UPDATE app_users SET default_language = 'en', default_region = 'GB' WHERE email = ?").run(EN);
}

test('neues Buch eines englischsprachigen Users: Abschnitte ohne Überschrift heissen «Section», nicht «Abschnitt»', async () => {
  enUser();
  const odt = await makeOdt([p('Motto'), h(1, 'One'), p('Text')].join(''));
  const jobId = shared.createJob('manuscript-import', 0, EN, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  mi.manuscriptBuffers.put(jobId, { buffer: odt, userEmail: EN, filename: 'book.odt' });
  await mi.runManuscriptImportJob(jobId, { userEmail: EN, mode: 'new-book', bookName: 'Book' });
  const job = shared.jobs.get(jobId);
  assert.equal(job.status, 'done', job.error || '');
  const names = (await contentStore.listPages(job.result.bookId, { session: { user: { email: EN } } })).map(x => x.name);
  assert.ok(names.includes('Section 1'), names.join(', '));
});

test('Abbruch beim Einfügen in ein bestehendes Buch: Angelegtes weg, Eigenes bleibt', async () => {
  const session = { session: { user: { email: OWNER } } };
  const { bookId: book } = ctx.dbSeed.seedBook({ name: 'Ziel', user: OWNER, role: 'owner', owner: OWNER });
  await contentStore.createPage({ book_id: book, name: 'Eigener Text', html: '<p>bleibt</p>' }, session);
  const odt = await makeOdt([h(1, 'A'), p('a'), h(1, 'B'), p('b'), h(1, 'C'), p('c')].join(''));
  const jobId = shared.createJob('manuscript-import', book, OWNER, 'job.label.manuscriptImport', {}, `t:${Math.random()}`);
  mi.manuscriptBuffers.put(jobId, { buffer: odt, userEmail: OWNER, filename: 'buch.odt' });
  const orig = contentStore.createPage;
  let n = 0;
  contentStore.createPage = async (...args) => {
    const r = await orig(...args);
    if (++n === 2) { shared.jobs.get(jobId).status = 'running'; shared.cancelJob(jobId, OWNER); }
    return r;
  };
  try {
    await mi.runManuscriptImportJob(jobId, { userEmail: OWNER, mode: 'merge', bookId: book });
  } finally { contentStore.createPage = orig; }
  assert.equal(shared.jobs.get(jobId).status, 'cancelled');
  assert.deepEqual((await contentStore.listPages(book, session)).map(x => x.name), ['Eigener Text']);
  assert.deepEqual(await contentStore.listChapters(book, session), []);
});

test('HTTP: Vorschau nennt Abschnitte in der Sprache des Zielbuchs, eine Vorschau pro User, Doppel-Schutz über den Inhalt', async () => {
  const { startApp } = require('./_helpers/http');
  const { contentHash } = require('../../lib/import-buffers');
  enUser();
  const srv = await startApp({ user: EN, mount: (app) => app.use('/jobs', mi.manuscriptImportRouter) });
  try {
    const odt = await makeOdt([p('Motto'), h(1, 'One'), p('Text')].join(''));
    const post = (path) => srv.api('POST', path, odt, { headers: { 'Content-Type': 'application/octet-stream' } });

    // Neues Buch: Sprache des Users
    let r = await post('/jobs/manuscript-import/preview?filename=book.odt');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.outline[0].name, 'Section 1');

    // Zielbuch auf Deutsch (book_settings de-CH): Vorschau zeigt, was der Import anlegt
    const { bookId: deBook } = ctx.dbSeed.seedBook({ name: 'Deutsch', user: EN, role: 'owner', owner: EN, buchtyp: 'roman' });
    r = await post(`/jobs/manuscript-import/preview?filename=book.odt&book_id=${deBook}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.outline[0].name, 'Abschnitt 1');

    // Fremdes Buch: kein Lesen über die Vorschau
    const { bookId: foreign } = ctx.dbSeed.seedBook({ name: 'Fremd', user: OWNER, role: 'owner', owner: OWNER });
    r = await post(`/jobs/manuscript-import/preview?filename=book.odt&book_id=${foreign}`);
    assert.equal(r.status, 403);

    // Laufende Vorschau desselben Users → 429
    mi._previewInFlight.add(EN);
    try {
      r = await post('/jobs/manuscript-import/preview?filename=book.odt');
      assert.equal(r.status, 429);
      assert.equal(r.json.error_code, 'PREVIEW_PENDING');
    } finally { mi._previewInFlight.delete(EN); }

    // Doppel-Schutz: gleicher Inhalt → derselbe Job; anderer Inhalt mit
    // gleichem Zielbuch → NICHT stillschweigend der alte Job.
    const { bookId: target } = ctx.dbSeed.seedBook({ name: 'Ziel', user: EN, role: 'owner', owner: EN });
    const sameKey = `merge:${target}:${contentHash(odt)}`;
    const running = shared.createJob('manuscript-import', target, EN, 'job.label.manuscriptImport', {}, sameKey);
    r = await post(`/jobs/manuscript-import?filename=book.odt&mode=merge&book_id=${target}`);
    assert.equal(r.json.jobId, running);
    assert.equal(r.json.deduplicated, true);
    shared.cancelJob(running, EN);
    const otherDoc = shared.createJob('manuscript-import', target, EN, 'job.label.manuscriptImport', {}, `merge:${target}`);
    r = await post(`/jobs/manuscript-import?filename=book.odt&mode=merge&book_id=${target}`);
    assert.notEqual(r.json?.jobId, otherDoc);
    assert.ok(!r.json?.deduplicated);
    shared.cancelJob(otherDoc, EN);
    if (r.json?.jobId) shared.cancelJob(r.json.jobId, EN);
  } finally { await srv.close(); }
});
