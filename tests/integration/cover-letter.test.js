'use strict';
// Integration: Anschreiben einer Einreichung — Job /jobs/cover-letter
// (routes/jobs/cover-letter.js) + Routen /submissions/:book/:id/cover-letter
// (routes/submission-cover-letter.js). Ohne Exposé kein Entwurf, Angaben aus
// Einreichung/Exposé/Publikation im Prompt, leerer Brief = Fehler, der Job
// schreibt nichts, Speichern/Lesen/Word, ACL viewer/editor.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

let ctx, srv;
const USER = 'tester@test.dev';
const VIEWER = 'mitarbeit@test.dev';
const NOW = '2026-12-01T10:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  srv = await startApp({ user: USER, mount: (app) => {
    app.use('/submissions', require('../../routes/submissions'));
    app.use('/submissions', require('../../routes/submission-cover-letter'));
    app.use('/jobs', require('../../routes/jobs/cover-letter').coverLetterRouter);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });
test.beforeEach(() => { ctx.mockAi.reset(); ctx.dbSeed.reset(); });

const db = () => ctx.dbSchema.db;
const isLetter = (e) => e.schemaKeys.length === 1 && e.schemaKeys[0] === 'brief';

function seed(bookId, { expose = true } = {}) {
  const chapterId = bookId * 100;
  ctx.dbSeed.setBook({
    chapters: [{ id: chapterId, book_id: bookId, name: 'Kap 1' }],
    pages: [{ id: chapterId + 1, book_id: bookId, chapter_id: chapterId, name: 'S 1', updated_at: NOW }],
    pageBodies: { [chapterId + 1]: '<p>Anna ging weiter.</p>' },
  });
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'owner')`).run(bookId, USER);
  db().prepare(`INSERT INTO book_access (book_id, user_email, role) VALUES (?, ?, 'viewer')`).run(bookId, VIEWER);
  db().prepare(`INSERT INTO book_publication (book_id, author_name, author_bio, zielgruppe, vergleichstitel, created_at, updated_at)
                VALUES (?, 'Autorin X', 'Lebt in Bern, Erzählungen in «Orte».', 'Familiensaga-Leser', 'Titel A – Autor B', ?, ?)`).run(bookId, NOW, NOW);
  if (expose) {
    require('../../db/expose').insertExpose({
      bookId, userEmail: USER, profil: 'narrativ', basis: 'single', sig: `s${bookId}`, model: 'm',
      result: { logline: 'Anna sucht ihren Bruder.', kurzinhalt: 'Bern, 1968: Anna sucht.', synopse: 'x', figuren: [], klappentext: 'y' },
    });
  }
  return require('../../db/book-submissions').createSubmission(bookId, {
    recipient: 'Agentur Muster', kind: 'agentur', contact: 'Petra Muster', status: 'geplant',
    materials: ['anschreiben', 'expose', 'leseprobe'],
  });
}

async function draft(bookId, subId) {
  const r = await srv.api('POST', '/jobs/cover-letter', { book_id: bookId, submission_id: subId });
  assert.equal(r.status, 200, r.text);
  return waitForJob(ctx.shared, r.json.jobId, { timeoutMs: 8000 });
}

test('Entwurf: Angaben aus Einreichung, Exposé und Publikation im Prompt; der Job speichert nichts', async () => {
  const sub = seed(701);
  let seen = null;
  ctx.mockAi.on(isLetter, ({ prompt }) => { seen = prompt; return { brief: 'Sehr geehrte Frau Muster,\n\nBrief.' }; });
  const job = await draft(701, sub.id);
  assert.equal(job.status, 'done', job.error);
  assert.equal(job.result.brief, 'Sehr geehrte Frau Muster,\n\nBrief.');
  assert.match(seen, /Name: Agentur Muster/);
  assert.match(seen, /Ansprechperson: Petra Muster/);
  assert.match(seen, /Art: Literaturagentur/);
  assert.match(seen, /Beigelegte Unterlagen: Exposé, Leseprobe/);
  assert.match(seen, /Logline: Anna sucht ihren Bruder\./);
  assert.match(seen, /Kurzinhalt: Bern, 1968/);
  assert.match(seen, /Lebt in Bern/);
  assert.match(seen, /Vergleichstitel: Titel A – Autor B/);
  assert.match(seen, /nicht abgeschlossen/);
  const stored = db().prepare('SELECT cover_letter FROM book_submissions WHERE id = ?').get(sub.id).cover_letter;
  assert.equal(stored, null, 'KI-Lauf überschreibt nie selbst das Feld');
});

test('Notizen und Leseprobe-Umfang der Einreichung stehen im Prompt', async () => {
  const sub = seed(608);
  require('../../db/book-submissions').updateSubmission(608, sub.id, { notes: 'Auf der Buchmesse getroffen', leseprobe_unit: 'normseiten', leseprobe_n: 25 });
  let prompt = '';
  ctx.mockAi.on(isLetter, (e) => { prompt = e.prompt; return { brief: 'Text' }; });
  assert.equal((await draft(608, sub.id)).status, 'done');
  assert.match(prompt, /Buchmesse getroffen/);
  assert.match(prompt, /25 Normseiten/);
});

test('Autorfassung des Exposés geht vor die KI-Fassung', async () => {
  const sub = seed(702);
  const run = require('../../db/expose').latestExpose(702, USER);
  require('../../db/expose').setExposeEdited(702, USER, run.id, { logline: 'Eigene Logline.', kurzinhalt: 'Eigener Kurzinhalt.', synopse: 'x', klappentext: 'y', figuren: [] });
  let seen = null;
  ctx.mockAi.on(isLetter, ({ prompt }) => { seen = prompt; return { brief: 'B' }; });
  assert.equal((await draft(702, sub.id)).status, 'done');
  assert.match(seen, /Logline: Eigene Logline\./);
});

test('Ohne Exposé: 400 COVER_LETTER_NO_EXPOSE, kein KI-Call', async () => {
  const sub = seed(703, { expose: false });
  let calls = 0;
  ctx.mockAi.on(isLetter, () => { calls++; return { brief: 'B' }; });
  const r = await srv.api('POST', '/jobs/cover-letter', { book_id: 703, submission_id: sub.id });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'COVER_LETTER_NO_EXPOSE');
  assert.equal(calls, 0);
});

test('Leerer Brief ist ein Fehler; fremde Einreichung 404; viewer darf nicht starten', async () => {
  const sub = seed(704);
  ctx.mockAi.on(isLetter, () => ({ brief: '   ' }));
  const job = await draft(704, sub.id);
  assert.equal(job.status, 'error');
  assert.equal(job.error, 'job.error.coverLetterIncomplete');
  const r404 = await srv.api('POST', '/jobs/cover-letter', { book_id: 704, submission_id: 999999 });
  assert.equal(r404.status, 404);
  const r403 = await srv.api('POST', '/jobs/cover-letter', { book_id: 704, submission_id: sub.id }, { as: VIEWER });
  assert.equal(r403.status, 403);
});

test('Speichern, Lesen, Word; viewer liest, schreibt nicht; leer löscht', async () => {
  const sub = seed(705);
  const base = `/submissions/705/${sub.id}/cover-letter`;
  assert.equal((await srv.api('GET', base)).json.cover_letter, '');
  assert.equal((await srv.api('GET', `${base}/docx`)).json.error_code, 'COVER_LETTER_EMPTY');

  const put = await srv.api('PUT', base, { cover_letter: 'Sehr geehrte Frau Muster,\n\nAbsatz.' });
  assert.equal(put.status, 200, put.text);
  const before = db().prepare('SELECT updated_at FROM book_submissions WHERE id = ?').get(sub.id).updated_at;
  assert.equal((await srv.api('GET', base, undefined, { as: VIEWER })).json.cover_letter, 'Sehr geehrte Frau Muster,\n\nAbsatz.');
  assert.equal((await srv.api('PUT', base, { cover_letter: 'x' }, { as: VIEWER })).status, 403);
  assert.equal(db().prepare('SELECT updated_at FROM book_submissions WHERE id = ?').get(sub.id).updated_at, before,
    'Brief rührt den Formular-Stand (optimistische Sperre) nicht an');

  const doc = await srv.api('GET', `${base}/docx`, undefined, { as: VIEWER });
  assert.equal(doc.status, 200);
  assert.match(doc.headers.get('content-type'), /wordprocessingml/);
  assert.match(doc.headers.get('content-disposition'), /-anschreiben-agentur-muster\.docx"/);

  assert.equal((await srv.api('PUT', base, { cover_letter: 42 })).status, 400);
  assert.equal((await srv.api('PUT', `/submissions/705/999999/cover-letter`, { cover_letter: 'x' })).status, 404);
  await srv.api('PUT', base, { cover_letter: '  ' });
  assert.equal(db().prepare('SELECT cover_letter FROM book_submissions WHERE id = ?').get(sub.id).cover_letter, null);
});

test('Kontaktdaten: Unterschrift fürs Kopieren und Briefkopf im Word', async () => {
  const sub = seed(705);
  const base = `/submissions/705/${sub.id}/cover-letter`;
  await srv.api('PUT', base, { cover_letter: 'Sehr geehrte Damen und Herren,\n\nAbsatz.' });
  assert.equal((await srv.api('GET', base)).json.signature, '', 'ohne Kontaktdaten keine Unterschrift');
  require('../../db/app-users').setContact(USER, { name: 'Cora Muster', address: 'Gasse 1\n8000 Zürich', email: 'c@example.org' });
  try {
    assert.equal((await srv.api('GET', base)).json.signature, 'Cora Muster\nGasse 1\n8000 Zürich\nc@example.org');
    const { buildCoverLetterDocx } = require('../../lib/cover-letter-docx');
    const { buffer } = await buildCoverLetterDocx({ text: 'Brief.', locale: 'de', contact: { name: 'Cora Muster', email: 'c@example.org' } });
    const JSZip = require('jszip');
    const xml = await (await JSZip.loadAsync(buffer)).file('word/document.xml').async('string');
    assert.ok(xml.indexOf('Cora Muster') > -1 && xml.indexOf('Cora Muster') < xml.indexOf('Brief.'), 'Briefkopf über dem Brief');
  } finally {
    require('../../db/app-users').setContact(USER, null);
  }
});

test('Briefkopf: Kontakt des Buch-Owners, auch wenn ein Mitarbeiter lädt', async () => {
  const sub = seed(706);
  const base = `/submissions/706/${sub.id}/cover-letter`;
  await srv.api('PUT', base, { cover_letter: 'Sehr geehrte Damen und Herren' });
  const users = require('../../db/app-users');
  users.setContact(USER, { name: 'Cora Muster', email: 'c@example.org' });
  users.setContact(VIEWER, { name: 'Mia Mitarbeit', email: 'm@example.org' });
  try {
    assert.equal((await srv.api('GET', base, undefined, { as: VIEWER })).json.signature, 'Cora Muster\nc@example.org');
    const doc = await srv.api('GET', `${base}/docx`, undefined, { as: VIEWER });
    assert.equal(doc.status, 200);
    const JSZip = require('jszip');
    const xml = await (await JSZip.loadAsync(doc.buf)).file('word/document.xml').async('string');
    assert.ok(xml.includes('c@example.org'), 'Briefkopf des Owners');
    assert.equal(xml.includes('m@example.org'), false, 'nicht der des herunterladenden Kontos');
  } finally {
    users.setContact(USER, null);
    users.setContact(VIEWER, null);
  }
});
