'use strict';
// Share-Links und Downloads nach Entzug des Buchzugriffs.
//
//   - DELETE/PUT /books/:id/access/:email und POST /books/:id/share (Herabstufung)
//     widerrufen die Links des Betroffenen, sobald er unter die Share-Rolle faellt
//   - Defense in depth: ein Link, dessen Ersteller die Rolle verloren hat, ist fuer
//     Leser tot (Reader 410, Kommentar 410, Fazit 404), auch ohne revoked_at
//   - PATCH /share/api/links/:token verlangt die Share-Rolle auf dem Buch
//   - Buch-Owner sieht fremde Links seines Buchs und darf sie widerrufen
//   - Fazit-POST ist gedrosselt; share_views waechst nicht pro Reload
//   - Export-Downloads (docx/epub/pdf/finetune), Rueckblick-Eintrag, Chat-Session, Quelle mit book_id:
//     Buch-ACL wird beim Lesen erneut geprueft
//
// Faehrt die echten Router unter Express hoch; die Fake-Session liefert den User.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('share-access-revocation');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const express = require('express');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');
const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const sl = require('../../db/share-links');
const rateLimit = require('../../lib/share-ratelimit');

const OWNER = 'owner@revoke.test';
const EDITOR = 'editor@revoke.test';
const STRANGER = 'fremd@revoke.test';
const BOOK = 8801;
const OTHER_BOOK = 8802;
const NOW = '2026-01-01T00:00:00.000Z';

let srv;
let PAGE;

function mount(app) {
  app.use('/share', require('../../routes/share'));
  app.use('/books', require('../../routes/book-access'));
  const jobs = express.Router();
  jobs.use(require('../../routes/jobs/docx-export').docxExportRouter);
  jobs.use(require('../../routes/jobs/epub-export').epubExportRouter);
  jobs.use(require('../../routes/jobs/pdf-export').pdfExportRouter);
  jobs.use(require('../../routes/jobs/finetune-export').finetuneExportRouter);
  app.use('/jobs', jobs);
  const history = express.Router();
  require('../../routes/history/reviews').register(history);
  app.use('/history', history);
  app.use('/chat', require('../../routes/chat'));
  app.use('/sources', require('../../routes/sources'));
}

test.before(async () => {
  for (const [email, name] of [[OWNER, 'Olga Owner'], [EDITOR, 'Eddi Editor'], [STRANGER, 'Fremd']]) {
    if (!appUsers.getUser(email)) appUsers.createUser({ email, displayName: name });
  }
  // book_access setzt erst beforeEach (wird dort jedes Mal geleert).
  ({ pageId: PAGE } = seedBook({ id: BOOK, name: 'Buch', user: null, page: '<p>GEHEIMTEXT</p>', pageName: 'Abschnitt', now: NOW }));
  seedBook({ id: OTHER_BOOK, name: 'Anderes Buch', user: null, now: NOW });
  srv = await startApp({ user: OWNER, mount });
});
test.after(() => srv.close());

test.beforeEach(() => {
  rateLimit._resetAll();
  for (const t of ['share_feedback', 'share_comments', 'share_views', 'share_links', 'book_access']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  bookAccess.grantAccess(BOOK, OWNER, 'owner', OWNER);
  bookAccess.grantAccess(BOOK, EDITOR, 'editor', OWNER);
  bookAccess.grantAccess(OTHER_BOOK, STRANGER, 'owner', STRANGER);
});

function editorLink() {
  return sl.createShareLink({ kind: 'page', pageId: PAGE, bookId: BOOK, ownerEmail: EDITOR });
}
const revokedAt = (token) => sl.getShareLinkByToken(token).revoked_at;

// ── 1a: Entzug / Herabstufung widerruft ────────────────────────────────────

test('DELETE /books/:id/access/:email widerruft die Links des Entfernten', async () => {
  const mine = sl.createShareLink({ kind: 'book', bookId: BOOK, ownerEmail: OWNER });
  const link = editorLink();
  const r = await srv.api('DELETE', `/books/${BOOK}/access/${encodeURIComponent(EDITOR)}`, null, { as: OWNER });
  assert.equal(r.status, 200);
  assert.ok(revokedAt(link.token), 'Link des Entfernten ist widerrufen');
  assert.equal(revokedAt(mine.token), null, 'Links anderer bleiben');
});

test('PUT /books/:id/access/:email unter editor widerruft, editor bleibt aktiv', async () => {
  const link = editorLink();
  let r = await srv.api('PUT', `/books/${BOOK}/access/${encodeURIComponent(EDITOR)}`, { role: 'editor' }, { as: OWNER });
  assert.equal(r.status, 200);
  assert.equal(revokedAt(link.token), null, 'gleiche Rolle → Link bleibt');
  r = await srv.api('PUT', `/books/${BOOK}/access/${encodeURIComponent(EDITOR)}`, { role: 'lektor' }, { as: OWNER });
  assert.equal(r.status, 200);
  assert.ok(revokedAt(link.token), 'Herabstufung auf lektor → widerrufen');
});

test('POST /books/:id/share mit niedrigerer Rolle widerruft ebenfalls', async () => {
  const link = editorLink();
  const r = await srv.api('POST', `/books/${BOOK}/share`, { email: EDITOR, role: 'viewer' }, { as: OWNER });
  assert.equal(r.status, 200);
  assert.ok(revokedAt(link.token));
});

// ── 1b: Defense in depth (Rolle weg, revoked_at noch leer) ─────────────────

test('Ersteller ohne Buchrolle: Reader 410, Kommentar 410, Fazit 410, Threads 410', async () => {
  const link = editorLink();
  let r = await srv.api('GET', `/share/${link.token}`, null, { as: null });
  assert.equal(r.status, 200, 'mit Rolle lesbar');
  bookAccess.revokeAccess(BOOK, EDITOR); // direkt, ohne Route → revoked_at bleibt leer
  assert.equal(revokedAt(link.token), null);
  r = await srv.api('GET', `/share/${link.token}`, null, { as: null });
  assert.equal(r.status, 410);
  assert.doesNotMatch(r.text, /GEHEIMTEXT/);
  r = await srv.api('POST', `/share/${link.token}/comment`, { body: 'hallo' }, { as: null });
  assert.equal(r.status, 410);
  r = await srv.api('POST', `/share/${link.token}/feedback`, { reader_token: 'abcdefgh12', rating: 4 }, { as: null });
  assert.equal(r.status, 410);
  r = await srv.api('GET', `/share/${link.token}/threads`, null, { as: null });
  assert.equal(r.status, 410);
});

test('Ersteller nur noch lektor: Link gilt als widerrufen', async () => {
  const link = editorLink();
  bookAccess.grantAccess(BOOK, EDITOR, 'lektor', OWNER);
  const r = await srv.api('GET', `/share/${link.token}`, null, { as: null });
  assert.equal(r.status, 410);
});

// ── 1c: PATCH verlangt die Share-Rolle ─────────────────────────────────────

test('PATCH /share/api/links/:token: Ersteller ohne editor-Rolle → 403', async () => {
  const link = editorLink();
  let r = await srv.api('PATCH', `/share/api/links/${link.token}`, { intro: 'neu' }, { as: EDITOR });
  assert.equal(r.status, 200);
  bookAccess.grantAccess(BOOK, EDITOR, 'viewer', OWNER);
  r = await srv.api('PATCH', `/share/api/links/${link.token}`, { intro: 'nochmal' }, { as: EDITOR });
  assert.equal(r.status, 403);
  assert.equal(sl.getShareLinkByToken(link.token).intro, 'neu');
  r = await srv.api('GET', `/share/api/links/${link.token}/comments`, null, { as: EDITOR });
  assert.equal(r.status, 200, 'Lesen bleibt mit viewer');
  bookAccess.revokeAccess(BOOK, EDITOR);
  r = await srv.api('GET', `/share/api/links/${link.token}/comments`, null, { as: EDITOR });
  assert.equal(r.status, 403, 'ohne Buchzugriff keine Kommentare mehr');
});

// ── 1d: Buch-Owner sieht und widerruft fremde Links ────────────────────────

test('GET /share/api/links?book_id: Owner sieht alle Links mit Ersteller, Editor nur eigene', async () => {
  const own = sl.createShareLink({ kind: 'book', bookId: BOOK, ownerEmail: OWNER });
  const foreign = editorLink();
  let r = await srv.api('GET', `/share/api/links?book_id=${BOOK}`, null, { as: OWNER });
  assert.equal(r.status, 200);
  const byToken = Object.fromEntries(r.json.map(x => [x.token, x]));
  assert.equal(byToken[own.token].mine, true);
  assert.equal(byToken[foreign.token].mine, false);
  assert.equal(byToken[foreign.token].owner_email, EDITOR);
  assert.equal(byToken[foreign.token].owner_display_name, 'Eddi Editor');
  assert.equal(byToken[foreign.token].creator_access, true);

  r = await srv.api('GET', `/share/api/links?book_id=${BOOK}`, null, { as: EDITOR });
  assert.deepEqual(r.json.map(x => x.token), [foreign.token]);

  r = await srv.api('GET', `/share/api/links?book_id=${BOOK}`, null, { as: STRANGER });
  assert.equal(r.status, 403, 'ohne Buchzugriff keine Liste');
});

test('DELETE /share/api/links/:token: Buch-Owner widerruft fremden Link, Editor nicht', async () => {
  const ownerLink = sl.createShareLink({ kind: 'book', bookId: BOOK, ownerEmail: OWNER });
  const foreign = editorLink();
  let r = await srv.api('DELETE', `/share/api/links/${ownerLink.token}`, null, { as: EDITOR });
  assert.equal(r.status, 404, 'Editor darf fremden Link nicht widerrufen');
  assert.equal(revokedAt(ownerLink.token), null);
  r = await srv.api('DELETE', `/share/api/links/${foreign.token}`, null, { as: STRANGER });
  assert.equal(r.status, 404, 'Fremder ohne Buchrolle → 404');
  r = await srv.api('DELETE', `/share/api/links/${foreign.token}`, null, { as: OWNER });
  assert.equal(r.status, 200);
  assert.ok(revokedAt(foreign.token));
  r = await srv.api('PATCH', `/share/api/links/${ownerLink.token}`, { intro: 'x' }, { as: EDITOR });
  assert.equal(r.status, 404, 'Bearbeiten bleibt beim Ersteller');
});

// ── 4: Fazit-Drossel + View-Dedupe ─────────────────────────────────────────

test('POST /share/:token/feedback ist pro Token + IP gedrosselt', async () => {
  const link = editorLink();
  let last;
  for (let i = 0; i < 40; i++) {
    last = await srv.api('POST', `/share/${link.token}/feedback`,
      { reader_token: `reader${String(i).padStart(4, '0')}`, rating: 5 }, { as: null });
    if (last.status === 429) break;
  }
  assert.equal(last.status, 429);
  assert.ok(last.json.retry_after > 0);
  const n = db.prepare('SELECT COUNT(*) n FROM share_feedback WHERE share_token = ?').get(link.token).n;
  assert.ok(n <= 30, `höchstens das Limit an Zeilen (${n})`);
});

test('GET /share/:token: Reloads desselben Besuchers legen keine neuen share_views an', async () => {
  const link = editorLink();
  for (let i = 0; i < 5; i++) assert.equal((await srv.api('GET', `/share/${link.token}`, null, { as: null })).status, 200);
  const n = db.prepare('SELECT COUNT(*) n FROM share_views WHERE share_token = ?').get(link.token).n;
  assert.equal(n, 1);
  assert.equal(sl.getShareLinkByToken(link.token).view_count, 5, 'Gesamtzähler zählt weiter jeden Aufruf');
});

// ── 2: Downloads + buchgebundene persönliche Zeilen ────────────────────────

test('Export-Downloads prüfen den Buchzugriff erneut (docx/epub/pdf), auch für den Job-Eigentümer', async () => {
  const { createJob } = require('../../routes/jobs/shared');
  const cases = [
    ['docx-export', (id) => `/jobs/docx-export/${id}/file`],
    ['epub-export', (id) => `/jobs/epub-export/${id}/file`],
    ['pdf-export', (id) => `/jobs/pdf-export/${id}/file`],
  ];
  for (const [type, url] of cases) {
    bookAccess.grantAccess(BOOK, EDITOR, 'editor', OWNER);
    const id = createJob(type, BOOK, EDITOR, 'job.label.docxExport', null, `t-${type}-${Date.now()}`);
    let r = await srv.api('GET', url(id), null, { as: EDITOR });
    assert.equal(r.status, 409, `${type}: mit Zugriff → noch nicht fertig`);
    bookAccess.revokeAccess(BOOK, EDITOR);
    r = await srv.api('GET', url(id), null, { as: EDITOR });
    assert.equal(r.status, 403, `${type}: ohne Zugriff → 403`);
  }
});

test('Finetune-Download prüft den Buchzugriff erneut', async () => {
  const url = `/jobs/finetune-export/train.jsonl?book_id=${BOOK}`;
  bookAccess.grantAccess(BOOK, EDITOR, 'editor', OWNER);
  let r = await srv.api('GET', url, null, { as: EDITOR });
  assert.equal(r.status, 404, 'mit Zugriff → noch kein gespeichertes Set');
  bookAccess.revokeAccess(BOOK, EDITOR);
  r = await srv.api('GET', url, null, { as: EDITOR });
  assert.equal(r.status, 403, 'ohne Zugriff → 403');
});

test('GET /history/rueckblick-entry/:id und /chat/session/:id: nach Entzug 403', async () => {
  const rid = db.prepare(`INSERT INTO tagebuch_rueckblicke (book_id, user_email, zeitraum, result_json)
                          VALUES (?, ?, '2026-01', '{}')`).run(BOOK, EDITOR).lastInsertRowid;
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at)
                          VALUES (?, 'book', ?, ?, ?)`).run(BOOK, EDITOR, NOW, NOW).lastInsertRowid;
  assert.equal((await srv.api('GET', `/history/rueckblick-entry/${rid}`, null, { as: EDITOR })).status, 200);
  assert.equal((await srv.api('GET', `/chat/session/${sid}`, null, { as: EDITOR })).status, 200);
  bookAccess.revokeAccess(BOOK, EDITOR);
  assert.equal((await srv.api('GET', `/history/rueckblick-entry/${rid}`, null, { as: EDITOR })).status, 403);
  assert.equal((await srv.api('GET', `/chat/session/${sid}`, null, { as: EDITOR })).status, 403);
});

// ── 3: Quelle mit fremdem book_id ──────────────────────────────────────────

test('GET /sources/:id?book_id=X verlangt Leserecht auf X', async () => {
  const { createSource } = require('../../db/sources/pool');
  const { linkSource } = require('../../db/sources/links');
  const src = createSource(OWNER, { title: 'Meine Quelle' });
  linkSource(BOOK, src.id);
  let r = await srv.api('GET', `/sources/${src.id}?book_id=${BOOK}`, null, { as: OWNER });
  assert.equal(r.status, 200);
  r = await srv.api('GET', `/sources/${src.id}?book_id=${OTHER_BOOK}`, null, { as: OWNER });
  assert.equal(r.status, 403, 'Kennzahlen eines fremden Buchs nicht abfragbar');
  r = await srv.api('GET', `/sources/${src.id}`, null, { as: OWNER });
  assert.equal(r.status, 200, 'Pool-Sicht ohne book_id bleibt');
});
