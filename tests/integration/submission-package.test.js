'use strict';
// Integration: Einreichungs-Paket — Job /jobs/submission-package
// (routes/jobs/submission-package.js). Die angekreuzten Unterlagen landen als
// Word-Dateien im ZIP; Fehlendes (Brief, Exposé, Vita) wird mit Grund genannt
// statt still ausgelassen; die Leseprobe folgt der Vorgabe der Einreichung,
// ohne Vorgabe dem Default; ohne Unterlagen 400; Download nur für den Starter.

const test = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

let ctx, srv;
const USER = 'tester@test.dev';
const VIEWER = 'mitarbeit@test.dev';
const NOW = '2026-12-01T10:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/jobs', require('../../routes/jobs/submission-package').submissionPackageRouter);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });
test.beforeEach(() => { ctx.dbSeed.reset(); });

const db = () => ctx.dbSchema.db;
const subs = () => require('../../db/book-submissions');

function seed(bookId, { expose = true, vita = 'Lebt in Bern.' } = {}) {
  const c1 = bookId * 100;
  const c2 = c1 + 50;
  const long = '<p>' + 'Wort '.repeat(400) + '</p>'; // ~2000 Zeichen ≈ 1,3 Normseiten
  ctx.dbSeed.setBook({
    chapters: [{ id: c1, book_id: bookId, name: 'Eins', position: 1 }, { id: c2, book_id: bookId, name: 'Zwei', position: 2 }],
    pages: [
      { id: c1 + 1, book_id: bookId, chapter_id: c1, name: 'A', position: 1, updated_at: NOW },
      { id: c2 + 1, book_id: bookId, chapter_id: c2, name: 'B', position: 1, updated_at: NOW },
    ],
    pageBodies: { [c1 + 1]: '<p>Anfang der Geschichte.</p>' + long, [c2 + 1]: '<p>Zweites Kapitel, geheim.</p>' + long },
  });
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'owner')`).run(bookId, USER);
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'viewer')`).run(bookId, VIEWER);
  db().prepare(`INSERT INTO book_publication (book_id, author_name, author_bio, created_at, updated_at)
                VALUES (?, 'Autorin X', ?, ?, ?)`).run(bookId, vita, NOW, NOW);
  if (expose) {
    require('../../db/expose').insertExpose({
      bookId, userEmail: USER, profil: 'narrativ', basis: 'single', sig: `s${bookId}`, model: 'm',
      result: { logline: 'Anna sucht.', kurzinhalt: 'K', synopse: 'Am Ende findet sie ihn.', figuren: [], klappentext: 'y' },
    });
  }
}

async function runPackage(bookId, subId, { as, text } = {}) {
  const r = await srv.api('POST', '/jobs/submission-package', { book_id: bookId, submission_id: subId, ...(text ? { text } : {}) }, as ? { as } : undefined);
  assert.equal(r.status, 200, r.text);
  return { jobId: r.json.jobId, job: await waitForJob(ctx.shared, r.json.jobId, { timeoutMs: 15000 }) };
}

async function zipOf(jobId, { as } = {}) {
  const res = await srv.api('GET', `/jobs/submission-package/${jobId}/file`, undefined, as ? { as } : undefined);
  assert.equal(res.status, 200, res.text);
  assert.match(res.headers.get('content-type'), /zip/);
  return JSZip.loadAsync(res.buf);
}

const docText = async (zip, name) =>
  (await JSZip.loadAsync(await zip.file(name).async('nodebuffer'))).file('word/document.xml').async('string');

test('Paket: angekreuzte Unterlagen als Word, Leseprobe nach Vorgabe, Fehlendes mit Grund', async () => {
  seed(801);
  const sub = subs().createSubmission(801, {
    recipient: 'Verlag Nord', kind: 'verlag', status: 'gesendet',
    materials: ['anschreiben', 'expose', 'synopsis', 'leseprobe', 'vita'],
    leseprobe_unit: 'chapters', leseprobe_n: 1,
  });
  const { jobId, job } = await runPackage(801, sub.id);
  assert.equal(job.status, 'done', JSON.stringify(job.error));
  const r = job.result;
  assert.deepEqual(r.included, ['expose', 'synopsis', 'leseprobe', 'vita']);
  assert.deepEqual(r.missing, [{ item: 'anschreiben', reason: 'noLetter' }]);
  assert.equal(r.leseprobe.unit, 'chapters');
  assert.equal(r.leseprobe.default, false);
  assert.match(r.filename, /einreichung-verlag-nord\.zip$/);

  const zip = await zipOf(jobId);
  const names = Object.keys(zip.files).sort();
  assert.equal(names.length, 4, names.join(', '));
  const probe = names.find(n => n.endsWith('-leseprobe.docx'));
  const xml = await docText(zip, probe);
  assert.ok(xml.includes('Anfang der Geschichte.'));
  assert.equal(xml.includes('geheim'), false, 'nur das erste Kapitel');
  assert.ok((await docText(zip, names.find(n => n.endsWith('-synopse.docx')))).includes('Am Ende findet sie ihn.'));
});

test('Paket: ohne Vorgabe die Default-Leseprobe, Brief und Kontakt im Anschreiben', async () => {
  seed(802);
  const sub = subs().createSubmission(802, { recipient: 'Agentur', kind: 'agentur', status: 'gesendet', materials: ['anschreiben', 'leseprobe'] });
  require('../../db/submission-cover-letter').setCoverLetter(802, sub.id, 'Sehr geehrte Damen und Herren');
  require('../../db/app-users').setContact(USER, { email: 'x@example.org' });
  try {
    const { jobId, job } = await runPackage(802, sub.id);
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    assert.deepEqual(job.result.included, ['anschreiben', 'leseprobe']);
    assert.equal(job.result.leseprobe.default, true);
    assert.equal(job.result.leseprobe.n, 30);
    const zip = await zipOf(jobId);
    const letter = await docText(zip, Object.keys(zip.files).find(n => n.endsWith('-anschreiben.docx')));
    assert.ok(letter.includes('x@example.org') && letter.includes('Sehr geehrte Damen und Herren'));
  } finally {
    require('../../db/app-users').setContact(USER, null);
  }
});

test('Paket eines Mitarbeiters: Briefkopf und Leseprobe-Titelseite mit dem Kontakt des Buch-Owners', async () => {
  seed(804);
  const sub = subs().createSubmission(804, { recipient: 'Verlag Süd', kind: 'verlag', status: 'gesendet', materials: ['anschreiben', 'leseprobe'] });
  require('../../db/submission-cover-letter').setCoverLetter(804, sub.id, 'Sehr geehrte Damen und Herren');
  const users = require('../../db/app-users');
  users.setContact(USER, { name: 'Cora Muster', email: 'owner@example.org' });
  users.setContact(VIEWER, { name: 'Mia Mitarbeit', email: 'viewer@example.org' });
  try {
    const { jobId, job } = await runPackage(804, sub.id, { as: VIEWER });
    assert.equal(job.status, 'done', JSON.stringify(job.error));
    const zip = await zipOf(jobId, { as: VIEWER });
    const names = Object.keys(zip.files);
    for (const suffix of ['-anschreiben.docx', '-leseprobe.docx']) {
      const xml = await docText(zip, names.find(n => n.endsWith(suffix)));
      assert.ok(xml.includes('owner@example.org'), `${suffix}: Kontakt des Owners`);
      assert.equal(xml.includes('viewer@example.org'), false, `${suffix}: nicht der des Mitarbeiters`);
    }
  } finally {
    users.setContact(USER, null);
    users.setContact(VIEWER, null);
  }
});

test('Paket: eingefrorene Fassung oder auf Wunsch der aktuelle Text', async () => {
  seed(805);
  const sub = subs().createSubmission(805, { recipient: 'Agentur', kind: 'agentur', status: 'angefordert', materials: ['manuskript'] });
  const snap = db().prepare(`INSERT INTO book_snapshots (book_id, seq, content_json, created_at) VALUES (805, 1, ?, ?)`)
    .run(JSON.stringify(await require('../../lib/content-store').loadBook(805, { session: { user: { email: USER } } })), NOW).lastInsertRowid;
  subs().setSubmissionSnapshot(805, sub.id, Number(snap));
  const live = (await runPackage(805, sub.id, { text: 'live' })).job;
  assert.equal(live.status, 'done', JSON.stringify(live.error));
  assert.deepEqual([live.result.snapshotId, live.result.hasSnapshot], [null, true]);
  const r = await srv.api('POST', '/jobs/submission-package', { book_id: 805, submission_id: sub.id, text: 'morgen' });
  assert.equal(r.status, 400);
});

test('Paket: nichts vorhanden → Fehler; keine Unterlagen → 400; fremder Download 403', async () => {
  seed(803, { expose: false, vita: '' });
  const none = subs().createSubmission(803, { recipient: 'X', kind: 'verlag', status: 'geplant', materials: [] });
  const r = await srv.api('POST', '/jobs/submission-package', { book_id: 803, submission_id: none.id });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'SUBMISSION_NO_MATERIALS');
  assert.equal((await srv.api('POST', '/jobs/submission-package', { book_id: 803, submission_id: 999999 })).status, 404);

  const empty = subs().createSubmission(803, { recipient: 'Y', kind: 'verlag', status: 'geplant', materials: ['expose', 'vita'] });
  const { job } = await runPackage(803, empty.id);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.packageEmpty');

  const ok = subs().createSubmission(803, { recipient: 'Z', kind: 'verlag', status: 'geplant', materials: ['manuskript'] });
  const { jobId, job: j2 } = await runPackage(803, ok.id, { as: VIEWER });
  assert.equal(j2.status, 'done', JSON.stringify(j2.error));
  const foreign = await srv.api('GET', `/jobs/submission-package/${jobId}/file`);
  assert.equal(foreign.status, 403, 'nur wer das Paket gestartet hat');
});
