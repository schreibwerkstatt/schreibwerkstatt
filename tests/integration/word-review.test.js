'use strict';
// Word-Rücklauf (docs/word-review.md) gegen eine echte DB und die echten Router:
//   - Vorschau schreibt nichts, der Job legt Import + Vorschläge + Kommentare an
//   - Owner-Leiste (book-comments) liefert die Importzeilen mit Herkunft
//   - Antworten, Erledigen, Vorschlag entscheiden laufen über die Kommentar-Routen
//   - ACL: Leser (viewer) darf weder einlesen noch sehen; Mitarbeiter sieht nur
//     eigene Importe, der Buch-Owner alle
//   - Import entfernen nimmt seine Zeilen mit
//   - DOCX-Export-Job mit include_review trägt die offenen Vorschläge als Änderung
//
// Testdaten: das Demo-Buch, überarbeitet von tests/fixtures/docx-review-fixture.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('word-review');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const { grantAccess } = require('../../db/book-access');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');
const { makeReviewedDocx, demoBundle, DEMO_EDITS } = require('../fixtures/docx-review-fixture');
const shared = require('../../routes/jobs/shared');
const wr = require('../../routes/jobs/word-review');

const OWNER = 'owner@word.test';
const EDITOR = 'editor@word.test';
const VIEWER = 'viewer@word.test';
const NOW = '2026-12-01T00:00:00.000Z';
let BOOK;
let srv;
let docx;

test.before(async () => {
  for (const [email, name] of [[OWNER, 'Olga Owner'], [EDITOR, 'Erik Editor'], [VIEWER, 'Vera Viewer']]) {
    if (!appUsers.getUser(email)) appUsers.createUser({ email, displayName: name });
  }
  BOOK = Number(seedBook({ name: 'Die Verwandlung', user: OWNER, role: 'owner', owner: OWNER, now: NOW }).bookId);
  grantAccess(BOOK, EDITOR, 'editor', OWNER);
  grantAccess(BOOK, VIEWER, 'viewer', OWNER);
  // Demo-Buch mit denselben Block-IDs wie der Export, aus dem die Fixture stammt.
  const bundle = demoBundle({ bookId: BOOK });
  let pos = 0;
  for (const g of bundle.groups) {
    const chapterId = db.prepare('INSERT INTO chapters (book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, ?)')
      .run(BOOK, g.chapter.name, pos++, NOW).lastInsertRowid;
    for (const p of g.pages) {
      db.prepare('INSERT INTO pages (book_id, page_name, chapter_id, position, updated_at, body_html) VALUES (?, ?, ?, ?, ?, ?)')
        .run(BOOK, p.p.name, chapterId, pos++, NOW, p.pd.html);
    }
  }
  docx = await makeReviewedDocx({ bundle });
  srv = await startApp({
    user: OWNER,
    mount: (app) => {
      app.use('/share', require('../../routes/share'));
      app.use('/jobs', wr.wordReviewRouter);
    },
  });
});
test.after(() => srv.close());

test.beforeEach(() => {
  db.prepare('DELETE FROM share_comments').run();
  db.prepare('DELETE FROM review_imports').run();
});

const DOCX_HEADERS = { 'Content-Type': 'application/octet-stream' };

async function importAs(email, filename = 'verwandlung-lektorat.docx', buffer = docx) {
  const jobId = shared.createJob('word-review', BOOK, email, 'job.label.wordReviewFile', { name: filename }, `t:${Math.random()}`);
  wr.reviewBuffers.put(jobId, { buffer, userEmail: email, filename });
  await wr.runWordReviewJob(jobId, { userEmail: email, bookId: BOOK, filename });
  const job = shared.jobs.get(jobId);
  assert.equal(job.status, 'done', job.error || '');
  return job.result;
}

test('Vorschau zählt, schreibt aber nichts', async () => {
  const r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, docx, { headers: DOCX_HEADERS });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.suggestions, 5);
  assert.equal(r.json.insert, 1);
  assert.equal(r.json.comments, 1);
  assert.equal(r.json.foreignBook, false);
  assert.deepEqual(r.json.report, []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM review_imports').get().n, 0);
});

// Export aus einem anderen Buch, dessen Block-IDs in diesem Buch zufällig auf
// andere Absätze zeigen (hier: um einen Block verschoben). Mit den Lesezeichen
// liefe jede Änderung in den falschen Block (Bericht `changed`); bei
// `foreignBook` wird nur über den Text zugeordnet und alles findet seinen Block.
test('Vorschau: Datei aus fremdem Buch ordnet über den Text zu, nicht über die Lesezeichen', async () => {
  const foreign = demoBundle({ bookId: BOOK + 1000 });
  const paras = foreign.groups.flatMap(g => g.pages);
  const bids = paras.flatMap(p => [...p.pd.html.matchAll(/data-bid="([^"]+)"/g)].map(m => m[1]));
  let k = 0;
  for (const p of paras) p.pd.html = p.pd.html.replace(/data-bid="[^"]+"/g, () => `data-bid="${bids[(++k) % bids.length]}"`);
  const buf = await makeReviewedDocx({ bundle: foreign });
  const r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, buf, { headers: DOCX_HEADERS });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.foreignBook, true);
  assert.equal(r.json.suggestions, 5);
  assert.equal(r.json.comments, 1);
  assert.deepEqual(r.json.report, []);
});

test('Vorschau: falsche Endung, kaputte Datei, Leser ohne Rolle', async () => {
  let r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.odt`, docx, { headers: DOCX_HEADERS });
  assert.equal(r.json.error_code, 'UNSUPPORTED_EXT');
  r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, Buffer.from('kein zip'), { headers: DOCX_HEADERS });
  assert.equal(r.status, 422);
  assert.equal(r.json.error_code, 'PARSE_FAILED');
  r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, docx, { headers: DOCX_HEADERS, as: VIEWER });
  assert.equal(r.status, 403);
});

test('Job legt Import an; Owner-Leiste zeigt die Zeilen mit Herkunft und Art', async () => {
  const res = await importAs(OWNER);
  assert.equal(res.suggestions, 5);
  const list = await srv.api('GET', `/share/api/review-imports?book_id=${BOOK}`);
  assert.equal(list.status, 200);
  assert.equal(list.json.length, 1);
  assert.equal(list.json[0].open_suggestions, 5);
  assert.equal(list.json[0].filename, 'verwandlung-lektorat.docx');
  const rows = (await srv.api('GET', `/share/api/book-comments/${BOOK}`)).json;
  const roots = rows.filter(r => !r.parent_id);
  assert.equal(roots.length, 6);
  assert.ok(roots.every(r => r.import_id === res.importId && r.share_token == null && r.link_kind === 'import'));
  assert.ok(roots.every(r => r.import_filename === 'verwandlung-lektorat.docx'));
  assert.deepEqual(roots.filter(r => r.suggestion_text != null).map(r => r.suggestion_kind).sort(),
    ['insert_after', 'replace', 'replace', 'replace', 'replace']);
  assert.ok(rows.some(r => r.parent_id && r.body === 'Steht so im Original.'));
});

test('Erneuter Import derselben Datei legt keine Dubletten an', async () => {
  await importAs(OWNER);
  const again = await importAs(OWNER, 'nochmal.docx');
  assert.equal(again.suggestions, 0);
  assert.equal(again.comments, 0);
  assert.ok(again.report.some(x => x.kind === 'duplicate'));
});

test('Erneuter Import: neue Word-Antwort landet am bestehenden Faden', async () => {
  const first = await importAs(OWNER);
  const [c] = DEMO_EDITS.comments;
  const withReply = await makeReviewedDocx({
    bundle: demoBundle({ bookId: BOOK }),
    edits: { ...DEMO_EDITS, comments: [{ ...c, replies: [...c.replies, { author: 'Lektorat Verlag', text: 'Dann lassen wir es.' }] }] },
  });
  const again = await importAs(OWNER, 'runde-zwei.docx', withReply);
  assert.equal(again.comments, 0);
  const root = db.prepare('SELECT id FROM share_comments WHERE import_id = ? AND parent_id IS NULL AND suggestion_text IS NULL').get(first.importId);
  const replies = db.prepare('SELECT body, import_id FROM share_comments WHERE parent_id = ? ORDER BY id').all(root.id);
  assert.deepEqual(replies.map(r => r.body), ['Steht so im Original.', 'Dann lassen wir es.']);
  assert.equal(replies[1].import_id, again.importId, 'neue Antwort gehört zum neuen Rücklauf');
});

test('Erneuter Import: erledigte Kommentare und entschiedene Vorschläge kommen nicht wieder', async () => {
  await importAs(OWNER);
  const rows = (await srv.api('GET', `/share/api/book-comments/${BOOK}`)).json;
  const comment = rows.find(r => !r.parent_id && r.suggestion_text == null);
  const sugg = rows.find(r => !r.parent_id && r.suggestion_kind === 'replace');
  assert.equal((await srv.api('PATCH', `/share/api/comments/${comment.id}/resolve`, { resolved: true })).status, 200);
  assert.equal((await srv.api('PATCH', `/share/api/comments/${sugg.id}/suggestion`, { state: 'rejected' })).status, 200);
  const again = await importAs(OWNER, 'nochmal.docx');
  assert.equal(again.suggestions, 0);
  assert.equal(again.comments, 0);
});

test('Ohne Rolle wird der Body gar nicht erst gelesen (403 vor 413)', async () => {
  const big = Buffer.alloc(51 * 1024 * 1024);
  const r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, big, { headers: DOCX_HEADERS, as: VIEWER });
  assert.equal(r.status, 403);
});

test('Antworten, erledigen und Vorschlag entscheiden auf Importzeilen', async () => {
  await importAs(OWNER);
  const rows = (await srv.api('GET', `/share/api/book-comments/${BOOK}`)).json;
  const comment = rows.find(r => !r.parent_id && r.suggestion_text == null);
  const sugg = rows.find(r => !r.parent_id && r.suggestion_kind === 'replace');

  let r = await srv.api('POST', `/share/api/comments/${comment.id}/replies`, { body: 'Danke, bleibt so.' });
  assert.equal(r.status, 200, r.text);
  r = await srv.api('PATCH', `/share/api/comments/${comment.id}/resolve`, { resolved: true });
  assert.equal(r.status, 200, r.text);
  r = await srv.api('PATCH', `/share/api/comments/${sugg.id}/suggestion`, { state: 'rejected' });
  assert.equal(r.status, 200, r.text);
  r = await srv.api('PATCH', `/share/api/comments/${sugg.id}/suggestion`, { state: 'accepted', expected_text: sugg.suggestion_text });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.comment.suggestion_state, 'accepted');

  const open = await srv.api('GET', `/share/api/review-imports/${sugg.import_id}/open`);
  assert.equal(open.status, 200);
  assert.equal(open.json.length, 4);
  assert.ok(open.json.every(x => Number.isInteger(x.page_id)), 'page_id aufgelöst');

  // Ein Leser (viewer) kommt an Importzeilen nicht heran.
  r = await srv.api('POST', `/share/api/comments/${comment.id}/replies`, { body: 'x' }, { as: VIEWER });
  assert.equal(r.status, 404);
});

test('Sichtbarkeit: Mitarbeiter sieht eigene Importe, Owner alle, Leser keine', async () => {
  await importAs(EDITOR, 'von-erik.docx');
  let r = await srv.api('GET', `/share/api/review-imports?book_id=${BOOK}`, null, { as: EDITOR });
  assert.equal(r.json.length, 1);
  assert.equal(r.json[0].mine, true);
  r = await srv.api('GET', `/share/api/review-imports?book_id=${BOOK}`);
  assert.equal(r.json.length, 1);
  assert.equal(r.json[0].mine, false);
  r = await srv.api('GET', `/share/api/review-imports?book_id=${BOOK}`, null, { as: VIEWER });
  assert.equal(r.status, 403);
  const imp = (await srv.api('GET', `/share/api/review-imports?book_id=${BOOK}`)).json[0];
  r = await srv.api('DELETE', `/share/api/review-imports/${imp.id}`, null, { as: VIEWER });
  assert.equal(r.status, 404);
});

test('Import entfernen nimmt Vorschläge, Kommentare und Antworten mit', async () => {
  const res = await importAs(OWNER);
  const r = await srv.api('DELETE', `/share/api/review-imports/${res.importId}`);
  assert.equal(r.status, 200, r.text);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM share_comments').get().n, 0);
  assert.equal((await srv.api('DELETE', `/share/api/review-imports/${res.importId}`)).status, 404);
});

test('Export mit include_review: offene Vorschläge als Word-Änderungen', async () => {
  await importAs(OWNER);
  const { openThreadsForExport } = require('../../db/review-imports');
  const threads = openThreadsForExport(OWNER, BOOK, { allLinks: true });
  assert.equal(threads.length, 6);
  const { buildDocxProfile } = require('../../lib/export-builders/docx');
  const JSZip = require('jszip');
  const buf = await buildDocxProfile(demoBundle({ bookId: BOOK }), { lang: 'de', reviewThreads: threads });
  const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
  assert.match(xml, /<w:ins [^>]*w:author="Lektorat Verlag"/);
  assert.match(xml, /<w:ins [^>]*w:author="Mitautorin Mia"/);
});

// ── Review-Fixes ────────────────────────────────────────────────────────────
test('Rundweg: Begründung eines Vorschlags wird beim Rücklauf kein neuer Kommentar', async () => {
  const reviewImports = require('../../db/review-imports');
  const { openThreadsForExport } = reviewImports;
  const { buildDocxProfile } = require('../../lib/export-builders/docx');
  const { blocksFromPages } = require('../../lib/docx-review/blocks');
  const bundle = demoBundle({ bookId: BOOK });
  const first = blocksFromPages(bundle.groups.flatMap(g => g.pages.map(x => ({ id: x.p.id, html: x.pd.html }))))[0];
  reviewImports.createImport({ bookId: BOOK, createdBy: OWNER, filename: 'vorher.docx', suggestions: [{
    author: 'Lea', bid: first.bid, quote: 'unruhigen Träumen', start: first.text.indexOf('unruhigen'), end: first.text.indexOf('unruhigen') + 17,
    text: 'wirren Träumen', kind: 'replace', body: 'Klingt besser.',
  }] });
  const buf = await buildDocxProfile(bundle, { lang: 'de', reviewThreads: openThreadsForExport(OWNER, BOOK, { allLinks: true }) });
  const again = await importAs(OWNER, 'rundweg.docx', buf);
  assert.equal(again.suggestions, 0);
  assert.equal(again.comments, 0, 'Begründung ist kein neuer Kommentar');
});

test('Erneuter Import durch Mitarbeiter: Antwort an fremdem Faden wird gemeldet, nicht angehängt', async () => {
  await importAs(OWNER);
  const [c] = DEMO_EDITS.comments;
  const withReply = await makeReviewedDocx({
    bundle: demoBundle({ bookId: BOOK }),
    edits: { ...DEMO_EDITS, comments: [{ ...c, replies: [...c.replies, { author: 'Lektorat Verlag', text: 'Dann lassen wir es.' }] }] },
  });
  const res = await importAs(EDITOR, 'von-erik.docx', withReply);
  assert.equal(res.comments, 0, 'Dublette auch gegen den fremden Faden');
  assert.equal(res.replies, 0);
  assert.ok(res.report.some(x => x.kind === 'hiddenThread'), JSON.stringify(res.report));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM share_comments WHERE body = 'Dann lassen wir es.'").get().n, 0);
});

test('Einlesen, während ein Import desselben Users läuft: 409 statt fremder jobId', async () => {
  const jobId = shared.createJob('word-review', BOOK, OWNER, 'job.label.wordReviewFile', { name: 'a.docx' });
  try {
    const r = await srv.api('POST', `/jobs/word-review?book_id=${BOOK}&filename=b.docx`, docx, { headers: DOCX_HEADERS });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.error_code, 'WORD_REVIEW_RUNNING');
    assert.equal(r.json.jobId, undefined);
  } finally {
    shared.failJob(jobId, new Error('test'));
  }
});

test('Vorschau: höchstens eine gleichzeitig je User', async () => {
  const release = wr.previewSlots.acquire(OWNER);
  try {
    const r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, docx, { headers: DOCX_HEADERS });
    assert.equal(r.status, 429, r.text);
    assert.equal(r.json.error_code, 'PREVIEW_PENDING');
    const other = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, docx, { headers: DOCX_HEADERS, as: EDITOR });
    assert.equal(other.status, 200, 'anderer User nicht betroffen');
  } finally {
    release();
  }
  const r = await srv.api('POST', `/jobs/word-review/preview?book_id=${BOOK}&filename=x.docx`, docx, { headers: DOCX_HEADERS });
  assert.equal(r.status, 200);
});

test('In Word erledigter Kommentar wird erledigt angelegt', () => {
  const { createImport } = require('../../db/review-imports');
  const { importId } = createImport({ bookId: BOOK, createdBy: OWNER, filename: 'x.docx', comments: [
    { author: 'Lea', body: 'Offen.', bid: null }, { author: 'Lea', body: 'Erledigt.', bid: null, done: true },
  ] });
  const rows = db.prepare('SELECT body, resolved_at FROM share_comments WHERE import_id = ? ORDER BY id').all(importId);
  assert.equal(rows[0].resolved_at, null);
  assert.match(rows[1].resolved_at || '', /Z$/);
});

test('Vorschlagsart insert_before wird gespeichert', async () => {
  const { createImport } = require('../../db/review-imports');
  const { importId } = createImport({ bookId: BOOK, createdBy: OWNER, filename: 'davor.docx', suggestions: [
    { author: 'Lea', bid: 'aaaa0001', quote: 'Erster', start: 0, end: 6, text: 'Neu am Kapitelanfang.', kind: 'insert_before', pageId: null },
  ] });
  const row = db.prepare('SELECT suggestion_kind, suggestion_text, suggestion_state FROM share_comments WHERE import_id = ?').get(importId);
  assert.deepEqual({ ...row }, { suggestion_kind: 'insert_before', suggestion_text: 'Neu am Kapitelanfang.', suggestion_state: 'open' });
});

// Zwischen Abgleich (Worker) und Anlegen kann der Faden gelöscht werden: die
// Antworten darauf dürfen den ganzen Rücklauf nicht abbrechen.
test('Antwort auf einen inzwischen gelöschten Faden wird ein eigener Kommentar, der Rest kommt an', () => {
  const { createImport } = require('../../db/review-imports');
  const first = createImport({ bookId: BOOK, createdBy: OWNER, filename: 'a.docx', comments: [{ author: 'Lea', body: 'Bleibt.', bid: null }] });
  const alive = db.prepare('SELECT id FROM share_comments WHERE import_id = ?').get(first.importId).id;
  const res = createImport({
    bookId: BOOK, createdBy: OWNER, filename: 'b.docx', report: [], unmatched: 0,
    suggestions: [{ author: 'Lea', bid: 'aaaa0001', quote: 'x', start: 0, end: 1, text: 'y' }],
    replies: [{ parentId: 999999, author: 'Lea', body: 'Eins.' }, { parentId: 999999, author: 'Mia', body: 'Zwei.' }, { parentId: alive, author: 'Lea', body: 'Drei.' }],
  });
  assert.deepEqual([res.suggestions, res.comments, res.replies, res.orphaned], [1, 1, 1, 1]);
  const rows = db.prepare('SELECT id, parent_id, body FROM share_comments WHERE import_id = ? AND suggestion_text IS NULL ORDER BY id').all(res.importId);
  assert.deepEqual(rows.map(r => [r.body, r.parent_id]), [['Eins.', null], ['Zwei.', rows[0].id], ['Drei.', alive]]);
  const imp = db.prepare('SELECT comment_count, unmatched_count, report_json FROM review_imports WHERE id = ?').get(res.importId);
  assert.deepEqual([imp.comment_count, imp.unmatched_count], [1, 1]);
  assert.deepEqual(JSON.parse(imp.report_json), [{ kind: 'comment', text: 'Eins.', author: 'Lea' }]);
});

test('Rundweg: Antwort an einem Vorschlag ohne Begründung kommt nicht als neuer Kommentar zurück', async () => {
  const { createImport, openThreadsForExport } = require('../../db/review-imports');
  const { buildDocxProfile } = require('../../lib/export-builders/docx');
  const { blocksFromPages } = require('../../lib/docx-review/blocks');
  const bundle = demoBundle({ bookId: BOOK });
  const [b] = blocksFromPages(bundle.groups.flatMap(g => g.pages.map(x => ({ id: x.p.id, html: x.pd.html }))));
  const { importId } = createImport({ bookId: BOOK, createdBy: OWNER, filename: 'a.docx', suggestions: [
    { author: 'Lea', bid: b.bid, quote: 'unruhigen', start: b.text.indexOf('unruhigen'), end: b.text.indexOf('unruhigen') + 9, text: 'wirren' }] });
  const id = db.prepare('SELECT id FROM share_comments WHERE import_id = ?').get(importId).id;
  assert.equal((await srv.api('POST', `/share/api/comments/${id}/replies`, { body: 'Lieber nicht.' })).status, 200);
  const buf = await buildDocxProfile(bundle, { lang: 'de', reviewThreads: openThreadsForExport(OWNER, BOOK, { allLinks: true }) });
  const again = await importAs(OWNER, 'rundweg.docx', buf);
  assert.deepEqual([again.suggestions, again.comments, again.replies], [0, 0, 0]);
});

test('Offene Vorschläge: gelöschter Absatz ohne Block nennt den Abschnitt, in dem sein Text noch steht', async () => {
  const page = db.prepare("SELECT page_id, body_html FROM pages WHERE book_id = ? AND body_html LIKE '%data-bid%' ORDER BY page_id LIMIT 1").get(BOOK);
  const text = require('../../lib/docx-review/blocks').blocksFromPages([{ id: page.page_id, html: page.body_html }])[0].text;
  // Ganz kurze und sehr lange Absätze zählen auch.
  const kurz = text.split(' ')[0], lang = 'Ein sehr langer Absatz ohne Ende. '.repeat(100).trim();
  const vorher = page.body_html;
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(`${vorher}<p>Davor. ${lang} Danach.</p><p>Er sagte «<em>Nein</em>» am Haus<strong>tor</strong>.<br>Zweite Zeile. Und mehr.</p>`, page.page_id);
  const add = (quote) => ({ kind: 'delete_block', bid: 'ffffffffffffff99', quote, start: 0, end: quote.length, text: '', author: 'L', date: null });
  const id = require('../../db/review-imports').createImport({ bookId: BOOK, createdBy: OWNER, filename: 'x.docx', suggestions: [add(text), add('Diesen Satz gibt es im Buch nirgends mehr.'), add('Er sagte «Nein» am Haustor.Zweite Zeile.'), add(kurz), add(lang)], comments: [], report: [] });
  const open = await srv.api('GET', `/share/api/review-imports/${id.importId ?? id.id ?? id}/open`);
  assert.equal(open.status, 200, open.text);
  assert.deepEqual(open.json.map(r => [r.page_id, r.text_page_id]), [[null, page.page_id], [null, null], [null, page.page_id], [null, page.page_id], [null, page.page_id]]);
  db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(vorher, page.page_id);
});
