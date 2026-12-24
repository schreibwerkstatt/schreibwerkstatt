'use strict';
// Route-Tests für die Buch-ACL an Stellen, an denen der Client das Buch
// mitschickt, der Server es aber aus dem Objekt ableiten muss:
//
//   - POST /chat/session       — page_id eines fremden Buchs mit eigenem book_id
//   - POST /jobs/check         — dasselbe für den Seiten-Lektorat-Job
//   - POST /jobs/chat          — Alt-Session, deren Seite nicht im Session-Buch liegt
//   - POST /usage/page/track   — fremde Seite unter eigenem Buch
//   - POST /usage/event        — fremdes Buch, Server-Event vom Client
//   - POST /content/pages      — eigenes book_id + fremdes chapter_id
//   - GET  /plot, /ideen/counts — ein Nicht-ACL-Fehler beim Rollen-Lookup darf
//     nicht als „erlaubt" durchgehen (guardBook statt `return !sendACLError`)
//   - PATCH/DELETE /share/api/comments/:id — nur der Link-Owner
//   - GET  /jobs/:id           — fremde Jobs antworten wie unbekannte (404),
//     entzogener Buchzugriff → 403
//   - GET  /openthesaurus/synonyms — fremdes Buch → 403 ohne Anfrage nach
//     aussen; Ausfall von OpenThesaurus → 502 statt leerer Liste
//
// Fährt die echten Router unter Express hoch; die Fake-Session liefert den User.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap, waitForJob } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

let ctx;
let db;
let srv;

const ME = 'autor@test.dev';
const OTHER = 'eindringling@test.dev';
const MY_BOOK = 9101;
const FOREIGN_BOOK = 9102;
const MY_PAGE = 91011;
const FOREIGN_PAGE = 91021;
const MY_CHAPTER = 9111;
const FOREIGN_CHAPTER = 9121;
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    const jobs = express.Router();
    jobs.use(require('../../routes/jobs/lektorat').lektoratRouter);
    jobs.use(require('../../routes/jobs/chat').chatRouter);
    jobs.use(require('../../routes/jobs/rueckblick').rueckblickRouter);
    jobs.use(require('../../routes/jobs/shared/router').sharedRouter);
    app.use('/jobs', jobs);
    app.use('/chat', require('../../routes/chat'));
    app.use('/usage', require('../../routes/usage'));
    app.use('/content', require('../../routes/content'));
    app.use('/plot', require('../../routes/plot'));
    app.use('/ideen', require('../../routes/ideen'));
    app.use(require('../../routes/proxies').router);
    const share = express.Router();
    require('../../routes/share/api').register(share);
    app.use('/share', share);
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = ME;
  const { grantAccess } = require('../../db/book-access');
  for (const t of ['share_comments', 'share_links', 'chat_messages', 'chat_sessions', 'user_page_usage', 'usage_events', 'book_access']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  ctx.dbSeed._wipeDb?.();
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  const insBook = db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)');
  insBook.run(MY_BOOK, 'Mein Buch', NOW, NOW);
  insBook.run(FOREIGN_BOOK, 'Fremdes Buch', NOW, NOW);
  const insChap = db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)');
  insChap.run(MY_CHAPTER, MY_BOOK, 'Mein Kapitel', NOW);
  insChap.run(FOREIGN_CHAPTER, FOREIGN_BOOK, 'Fremdes Kapitel', NOW);
  const insPage = db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
                              VALUES (?, ?, ?, ?, 0, ?, ?)`);
  insPage.run(MY_PAGE, MY_BOOK, 'Meine Seite', MY_CHAPTER, NOW, '<p>Eigener Text.</p>');
  insPage.run(FOREIGN_PAGE, FOREIGN_BOOK, 'Geheime Seite', FOREIGN_CHAPTER, NOW, '<p>Geheimer Fremdtext.</p>');
  grantAccess(MY_BOOK, ME, 'editor', ME);
  grantAccess(FOREIGN_BOOK, OTHER, 'owner', OTHER);
});

// ── Seiten-Chat ─────────────────────────────────────────────────────────────

test('POST /chat/session: fremde Seite mit eigenem book_id → 403, keine Session', async () => {
  const r = await srv.api('POST', '/chat/session', { book_id: MY_BOOK, page_id: FOREIGN_PAGE });
  assert.equal(r.status, 403);
  assert.equal(r.json.error_code, 'NO_BOOK_ACCESS');
  const n = db.prepare('SELECT COUNT(*) AS n FROM chat_sessions').get().n;
  assert.equal(n, 0);
});

test('POST /chat/session: eigene Seite → Session im Buch der Seite; GET liefert keinen Snapshot', async () => {
  // Client-book_id wird ignoriert — das Buch kommt aus der Seite.
  const r = await srv.api('POST', '/chat/session', { book_id: FOREIGN_BOOK, page_id: MY_PAGE });
  assert.equal(r.status, 200);
  const row = db.prepare('SELECT book_id, page_id, opening_page_text FROM chat_sessions WHERE id = ?').get(r.json.id);
  assert.equal(row.book_id, MY_BOOK);
  assert.equal(row.page_id, MY_PAGE);
  assert.match(row.opening_page_text, /Eigener Text/);

  const g = await srv.api('GET', `/chat/session/${r.json.id}`);
  assert.equal(g.status, 200);
  assert.equal(g.json.page_name, 'Meine Seite');
  assert.ok(!('opening_page_text' in g.json), 'Snapshot bleibt serverseitig');
});

test('POST /chat/session: fehlende/unbekannte Seite → 400/404', async () => {
  assert.equal((await srv.api('POST', '/chat/session', { book_id: MY_BOOK })).json.error_code, 'PAGE_ID_REQUIRED');
  const r = await srv.api('POST', '/chat/session', { page_id: 999999 });
  assert.equal(r.status, 404);
  assert.equal(r.json.error_code, 'PAGE_NOT_FOUND');
});

test('POST /chat/session: Orphan-Cleanup räumt leere Sessions älter als 60 s', async () => {
  const old = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const fresh = new Date(Date.now() - 10 * 1000).toISOString();
  const ins = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, user_email, created_at, last_message_at)
                          VALUES (?, ?, ?, ?, ?)`);
  const oldId = ins.run(MY_BOOK, MY_PAGE, ME, old, old).lastInsertRowid;
  const freshId = ins.run(MY_BOOK, MY_PAGE, ME, fresh, fresh).lastInsertRowid;
  const r = await srv.api('POST', '/chat/session', { page_id: MY_PAGE });
  assert.equal(r.status, 200);
  const ids = db.prepare('SELECT id FROM chat_sessions ORDER BY id').all().map(x => x.id);
  assert.ok(!ids.includes(Number(oldId)), 'alte leere Session entfernt');
  assert.ok(ids.includes(Number(freshId)), 'junge Session bleibt (Schonfrist)');
});

test('POST /jobs/chat: Session, deren Seite nicht im Session-Buch liegt → 404, kein Job', async () => {
  // Alt-Session aus der Zeit, als der Client das Buch bestimmte.
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, user_email, created_at, last_message_at)
                         VALUES (?, ?, ?, ?, ?)`).run(MY_BOOK, FOREIGN_PAGE, ME, NOW, NOW).lastInsertRowid;
  const r = await srv.api('POST', '/jobs/chat', { session_id: Number(id), message: 'Worum geht es?' });
  assert.equal(r.status, 404);
  assert.equal(r.json.error_code, 'SESSION_NOT_FOUND');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chat_messages').get().n, 0);
});

test('POST /jobs/chat: Buch-Session unter dem Seiten-Chat-Job → 404', async () => {
  const id = db.prepare(`INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at)
                         VALUES (?, 'book', ?, ?, ?)`).run(MY_BOOK, ME, NOW, NOW).lastInsertRowid;
  const r = await srv.api('POST', '/jobs/chat', { session_id: Number(id), message: 'Hallo' });
  assert.equal(r.status, 404);
});

// ── Seiten-Lektorat ─────────────────────────────────────────────────────────

test('POST /jobs/check: fremde Seite mit eigenem book_id → 403, kein Job', async () => {
  const before = ctx.shared.jobs.size;
  const r = await srv.api('POST', '/jobs/check', { book_id: MY_BOOK, page_id: FOREIGN_PAGE, page_name: 'x' });
  assert.equal(r.status, 403);
  assert.equal(r.json.error_code, 'NO_BOOK_ACCESS');
  assert.equal(ctx.shared.jobs.size, before);
});

test('POST /jobs/check: eigene Seite → Job im Buch der Seite', async () => {
  const r = await srv.api('POST', '/jobs/check', { book_id: FOREIGN_BOOK, page_id: MY_PAGE });
  assert.equal(r.status, 200);
  const job = ctx.shared.jobs.get(r.json.jobId);
  assert.equal(job.bookId, String(MY_BOOK));
  assert.equal(job.dedupId, String(MY_PAGE));
  // Job ohne Mock-Handler auslaufen lassen, damit er nicht in den nächsten Test läuft.
  await waitForJob(ctx.shared, r.json.jobId);
});

test('GET /jobs/:id: eigener Job lesbar, fremder Job → 404', async () => {
  const r = await srv.api('POST', '/jobs/check', { page_id: MY_PAGE });
  assert.equal(r.status, 200);
  const mine = await srv.api('GET', `/jobs/${r.json.jobId}`);
  assert.equal(mine.status, 200);
  srv.user = OTHER;
  const foreign = await srv.api('GET', `/jobs/${r.json.jobId}`);
  assert.equal(foreign.status, 404);
  assert.equal(foreign.json.error_code, 'JOB_NOT_FOUND');
  srv.user = ME;
  await waitForJob(ctx.shared, r.json.jobId);
});

test('GET /jobs/:id: entzogener Buchzugriff → 403; Job ohne Buch bleibt per E-Mail lesbar', async () => {
  const { revokeAccess } = require('../../db/book-access');
  const r = await srv.api('POST', '/jobs/check', { page_id: MY_PAGE });
  assert.equal(r.status, 200);
  assert.equal((await srv.api('GET', `/jobs/${r.json.jobId}`)).status, 200);
  revokeAccess(MY_BOOK, ME);
  const revoked = await srv.api('GET', `/jobs/${r.json.jobId}`);
  assert.equal(revoked.status, 403);
  assert.equal(revoked.json.error_code, 'NO_BOOK_ACCESS');
  await waitForJob(ctx.shared, r.json.jobId);

  const bookless = ctx.shared.createJob('autorenprofil', 0, ME, 'job.label.autorenprofil');
  try {
    const own = await srv.api('GET', `/jobs/${bookless}`);
    assert.equal(own.status, 200);
    assert.equal(own.json.id, bookless);
    srv.user = OTHER;
    assert.equal((await srv.api('GET', `/jobs/${bookless}`)).status, 404);
  } finally {
    ctx.shared.jobs.delete(bookless);
  }
});

// ── Usage ───────────────────────────────────────────────────────────────────

test('POST /usage/page/track: fremde Seite → 403, eigene Seite unter ihrem Buch', async () => {
  const r = await srv.api('POST', '/usage/page/track', { book_id: MY_BOOK, page_id: FOREIGN_PAGE });
  assert.equal(r.status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_page_usage').get().n, 0);

  const ok = await srv.api('POST', '/usage/page/track', { book_id: FOREIGN_BOOK, page_id: MY_PAGE });
  assert.equal(ok.status, 200);
  const row = db.prepare('SELECT book_id FROM user_page_usage WHERE page_id = ?').get(MY_PAGE);
  assert.equal(row.book_id, MY_BOOK);
});

test('POST /usage/event: Client-Event mit eigenem Buch, Meta zugeschnitten', async () => {
  const r = await srv.api('POST', '/usage/event', { event: 'editor.close', book_id: MY_BOOK, meta: { editor: 'focus', durationSec: 90, text: 'Geheim' } });
  assert.equal(r.status, 204);
  const row = db.prepare('SELECT user_email, book_id, event, meta_json FROM usage_events').get();
  assert.deepEqual({ ...row, meta: JSON.parse(row.meta_json), meta_json: undefined },
    { user_email: ME, book_id: MY_BOOK, event: 'editor.close', meta: { editor: 'focus', durationSec: 90 }, meta_json: undefined });
});

test('POST /usage/event: fremdes Buch → 403, Server-Event → 400, nichts geschrieben', async () => {
  assert.equal((await srv.api('POST', '/usage/event', { event: 'editor.open', book_id: FOREIGN_BOOK, meta: { editor: 'book' } })).status, 403);
  const forged = await srv.api('POST', '/usage/event', { event: 'auth.login', meta: { method: 'local' } });
  assert.equal(forged.status, 400);
  assert.equal(forged.json.error_code, 'INVALID_EVENT');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM usage_events').get().n, 0);
});

// ── Content ─────────────────────────────────────────────────────────────────

test('POST /content/pages: eigenes book_id + fremdes chapter_id → 400, keine Seite', async () => {
  const r = await srv.api('POST', '/content/pages', { book_id: MY_BOOK, chapter_id: FOREIGN_CHAPTER, name: 'Neu' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'CHAPTER_NOT_IN_BOOK');
  const n = db.prepare("SELECT COUNT(*) AS n FROM pages WHERE page_name = 'Neu'").get().n;
  assert.equal(n, 0);
});

test('POST /content/pages: eigenes Kapitel → Seite angelegt', async () => {
  const r = await srv.api('POST', '/content/pages', { book_id: MY_BOOK, chapter_id: MY_CHAPTER, name: 'Neu' });
  assert.equal(r.status, 200);
  assert.equal(r.json.chapter_id, MY_CHAPTER);
});

test('POST /content/chapters: fremdes parent_chapter_id → 400', async () => {
  const r = await srv.api('POST', '/content/chapters', { book_id: MY_BOOK, name: 'Unter', parent_chapter_id: FOREIGN_CHAPTER });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'CHAPTER_NOT_IN_BOOK');
});

// ── Guard: Nicht-ACL-Fehler ────────────────────────────────────────────────

// Der Rollen-Lookup scheitert mit einem DB-Fehler (Tabelle weg). Das darf nie
// als „erlaubt" gedeutet werden: der Request endet mit 500, nicht mit Daten.
async function withBrokenRoleLookup(fn) {
  db.prepare('ALTER TABLE book_access RENAME TO book_access_broken').run();
  try { return await fn(); }
  finally { db.prepare('ALTER TABLE book_access_broken RENAME TO book_access').run(); }
}

test('GET /plot: DB-Fehler im Rollen-Lookup → 500, kein Durchlass', async () => {
  const ok = await srv.api('GET', `/plot?book_id=${MY_BOOK}`);
  assert.equal(ok.status, 200);
  const r = await withBrokenRoleLookup(() => srv.api('GET', `/plot?book_id=${MY_BOOK}`));
  assert.equal(r.status, 500);
});

test('GET /ideen/counts: DB-Fehler im Rollen-Lookup → 500, kein Durchlass', async () => {
  const ok = await srv.api('GET', `/ideen/counts?book_id=${MY_BOOK}`);
  assert.equal(ok.status, 200);
  const r = await withBrokenRoleLookup(() => srv.api('GET', `/ideen/counts?book_id=${MY_BOOK}`));
  assert.equal(r.status, 500);
});

test('GET /plot, /ideen: fremdes Buch → 403, ohne Login → 401 NOT_LOGGED_IN', async () => {
  assert.equal((await srv.api('GET', `/plot?book_id=${FOREIGN_BOOK}`)).status, 403);
  assert.equal((await srv.api('GET', `/ideen/board?book_id=${FOREIGN_BOOK}`)).status, 403);
  srv.user = null;
  const p = await srv.api('GET', `/plot?book_id=${MY_BOOK}`);
  assert.equal(p.status, 401);
  assert.equal(p.json.error_code, 'NOT_LOGGED_IN');
  const i = await srv.api('GET', `/ideen/board?book_id=${MY_BOOK}`);
  assert.equal(i.status, 401);
  assert.equal(i.json.error_code, 'NOT_LOGGED_IN');
});

test('POST /ideen ohne Anker → Buch-Idee; Zuordnen nur auf Stellen DIESES Buchs', async () => {
  srv.user = ME;
  // Zweiter Abschnitt: ein Einabschnitts-Kapitel ist EIN Ort, sein Kapitel-
  // Anker würde zum Abschnitt (lib/idee-anchor.js) — hier geht es um den Umzug
  // zwischen zwei verschiedenen Ankern.
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, chapter_id, position, updated_at, body_html)
              VALUES (?, ?, ?, ?, 1, ?, ?)`).run(MY_PAGE + 1, MY_BOOK, 'Zweite Seite', MY_CHAPTER, NOW, '<p>Mehr.</p>');
  const created = await srv.api('POST', '/ideen', { book_id: MY_BOOK, content: 'Einfall ohne Ort' });
  assert.equal(created.status, 200);
  assert.equal(created.json.page_id, null);
  assert.equal(created.json.chapter_id, null);
  const id = created.json.id;

  // Beide Anker zugleich bleibt ein Scope-Fehler.
  const both = await srv.api('POST', '/ideen', { book_id: MY_BOOK, page_id: MY_PAGE, chapter_id: MY_CHAPTER, content: 'x' });
  assert.equal(both.json.error_code, 'INVALID_SCOPE');

  // Fremdes Kapitel → BOOK_MISMATCH, die Idee bleibt Buch-Idee.
  const foreign = await srv.api('PATCH', `/ideen/${id}`, { chapter_id: FOREIGN_CHAPTER });
  assert.equal(foreign.status, 400);
  assert.equal(foreign.json.error_code, 'BOOK_MISMATCH');

  const assigned = await srv.api('PATCH', `/ideen/${id}`, { chapter_id: MY_CHAPTER });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.json.chapter_id, MY_CHAPTER);

  // Kapitel → Abschnitt: der neue Anker leert den alten.
  const toPage = await srv.api('PATCH', `/ideen/${id}`, { page_id: MY_PAGE });
  assert.equal(toPage.status, 200);
  assert.equal(toPage.json.page_id, MY_PAGE);
  assert.equal(toPage.json.chapter_id, null);

  // Und zurück: Abschnitt → Kapitel.
  const toChapter = await srv.api('PATCH', `/ideen/${id}`, { chapter_id: MY_CHAPTER });
  assert.equal(toChapter.status, 200);
  assert.equal(toChapter.json.chapter_id, MY_CHAPTER);
  assert.equal(toChapter.json.page_id, null);

  // Fremdes Ziel bleibt BOOK_MISMATCH, der Anker unverändert.
  const foreignPage = await srv.api('PATCH', `/ideen/${id}`, { page_id: FOREIGN_PAGE });
  assert.equal(foreignPage.json.error_code, 'BOOK_MISMATCH');

  // Zurück ins Buch: beide Felder, beide null. Eine halbe Angabe bleibt Scope-Fehler.
  const half = await srv.api('PATCH', `/ideen/${id}`, { page_id: MY_PAGE, chapter_id: null });
  assert.equal(half.json.error_code, 'INVALID_SCOPE');
  const toBook = await srv.api('PATCH', `/ideen/${id}`, { page_id: null, chapter_id: null });
  assert.equal(toBook.status, 200);
  assert.equal(toBook.json.page_id, null);
  assert.equal(toBook.json.chapter_id, null);

  // Eine abgeschlossene Idee wandert auch nicht ins Buch zurück.
  await srv.api('PATCH', `/ideen/${id}`, { chapter_id: MY_CHAPTER });
  await srv.api('PATCH', `/ideen/${id}`, { status: 'erledigt' });
  const closed = await srv.api('PATCH', `/ideen/${id}`, { page_id: null, chapter_id: null });
  assert.equal(closed.json.error_code, 'IDEE_CLOSED');
});

test('PUT /ideen/order: fremdes Buch → 403, fremde Idee kippt die ganze Reihenfolge', async () => {
  srv.user = ME;
  const a = (await srv.api('POST', '/ideen', { book_id: MY_BOOK, content: 'eins' })).json.id;
  const b = (await srv.api('POST', '/ideen', { book_id: MY_BOOK, content: 'zwei' })).json.id;
  assert.equal((await srv.api('PUT', '/ideen/order', { book_id: FOREIGN_BOOK, ids: [a, b] })).status, 403);

  srv.user = OTHER;
  const fremd = (await srv.api('POST', '/ideen', { book_id: FOREIGN_BOOK, content: 'fremd' })).json.id;
  srv.user = ME;
  const mixed = await srv.api('PUT', '/ideen/order', { book_id: MY_BOOK, ids: [b, fremd, a] });
  assert.equal(mixed.status, 400);
  assert.equal(mixed.json.error_code, 'ORDER_MISMATCH');

  assert.equal((await srv.api('PUT', '/ideen/order', { book_id: MY_BOOK, ids: [a, a] })).json.error_code, 'ORDER_REQ');

  const ok = await srv.api('PUT', '/ideen/order', { book_id: MY_BOOK, ids: [b, a] });
  assert.equal(ok.status, 200);
  const board = (await srv.api('GET', `/ideen/board?book_id=${MY_BOOK}`)).json.ideen;
  const order = new Map(board.map(i => [i.id, i.sort_order]));
  assert.deepEqual([order.get(b), order.get(a)], [1, 2]);
});

// ── Share-API: Owner-Endpunkte ─────────────────────────────────────────────

function seedComment() {
  const shareLinks = require('../../db/share-links');
  const link = shareLinks.createShareLink({ kind: 'page', pageId: MY_PAGE, bookId: MY_BOOK, ownerEmail: ME });
  const c = shareLinks.insertComment({ token: link.token, readerName: 'Leser', body: 'Schöner Absatz.' });
  return c.id;
}
const commentExists = (id) => !!db.prepare('SELECT 1 FROM share_comments WHERE id = ?').get(id);

test('PATCH /share/api/comments/:id/resolve: nur der Link-Owner', async () => {
  const id = seedComment();
  srv.user = OTHER;
  const foreign = await srv.api('PATCH', `/share/api/comments/${id}/resolve`, { resolved: true });
  assert.equal(foreign.status, 404);
  assert.equal(db.prepare('SELECT resolved_at FROM share_comments WHERE id = ?').get(id).resolved_at, null);

  srv.user = null;
  const anon = await srv.api('PATCH', `/share/api/comments/${id}/resolve`, { resolved: true });
  assert.equal(anon.status, 401);
  assert.equal(anon.json.error_code, 'NOT_LOGGED_IN');

  srv.user = ME;
  const own = await srv.api('PATCH', `/share/api/comments/${id}/resolve`, { resolved: true });
  assert.equal(own.status, 200);
  assert.ok(db.prepare('SELECT resolved_at FROM share_comments WHERE id = ?').get(id).resolved_at);
});

test('DELETE /share/api/comments/:id: nur der Link-Owner', async () => {
  const id = seedComment();
  srv.user = OTHER;
  assert.equal((await srv.api('DELETE', `/share/api/comments/${id}`)).status, 404);
  assert.ok(commentExists(id));

  srv.user = null;
  assert.equal((await srv.api('DELETE', `/share/api/comments/${id}`)).status, 401);
  assert.ok(commentExists(id));

  srv.user = ME;
  assert.equal((await srv.api('DELETE', `/share/api/comments/${id}`)).status, 200);
  assert.ok(!commentExists(id));
});

// ── startBookJob (routes/jobs/shared/start-job.js) ─────────────────────────

test('startBookJob: 400 ohne book_id, 403 fremdes Buch, sonst Job mit String-Dedup-ID', async () => {
  const bad = await srv.api('POST', '/jobs/rueckblick', { zeitraum: '2026' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error_code, 'BOOK_ID_REQUIRED');

  const before = ctx.shared.jobs.size;
  const foreign = await srv.api('POST', '/jobs/rueckblick', { book_id: FOREIGN_BOOK, zeitraum: '2026' });
  assert.equal(foreign.status, 403);
  assert.equal(ctx.shared.jobs.size, before);

  // Der Rückblick ist Tagebüchern vorbehalten (lib/buchtyp.js#isTagebuchBook).
  const prevSettings = db.prepare('SELECT buchtyp FROM book_settings WHERE book_id = ?').get(MY_BOOK);
  db.prepare(`INSERT INTO book_settings (book_id, language, region, updated_at, buchtyp) VALUES (?, 'de', 'CH', ?, 'tagebuch')
              ON CONFLICT(book_id) DO UPDATE SET buchtyp = 'tagebuch'`).run(MY_BOOK, NOW);
  const ok = await srv.api('POST', '/jobs/rueckblick', { book_id: MY_BOOK, zeitraum: '2026' });
  if (prevSettings) db.prepare('UPDATE book_settings SET buchtyp = ? WHERE book_id = ?').run(prevSettings.buchtyp, MY_BOOK);
  else db.prepare('DELETE FROM book_settings WHERE book_id = ?').run(MY_BOOK);
  assert.equal(ok.status, 200);
  const job = ctx.shared.jobs.get(ok.json.jobId);
  assert.equal(job.type, 'rueckblick');
  assert.equal(job.bookId, String(MY_BOOK));
  assert.equal(job.dedupId, `${MY_BOOK}:2026`);
  await waitForJob(ctx.shared, ok.json.jobId);
});

// ── Seiten-Chat: Vorschlags-Status, Nachrichtentyp, Session-Liste ───────────

function seedPageChat(email = ME, vorschlaege = [{ original: 'Eigener', ersatz: 'Mein' }]) {
  const sid = db.prepare(`INSERT INTO chat_sessions (book_id, page_id, kind, user_email, created_at, last_message_at)
                          VALUES (?, ?, 'page', ?, ?, ?)`).run(MY_BOOK, MY_PAGE, email, NOW, NOW).lastInsertRowid;
  const mid = db.prepare(`INSERT INTO chat_messages (session_id, role, content, vorschlaege, created_at) VALUES (?, 'assistant', 'A', ?, ?)`)
    .run(sid, JSON.stringify(vorschlaege), NOW).lastInsertRowid;
  return { sid, mid };
}
const vorschlagOf = (mid) => JSON.parse(db.prepare('SELECT vorschlaege FROM chat_messages WHERE id = ?').get(mid).vorschlaege)[0];

test('PATCH /chat/message/:id/vorschlag/:idx/status: verwerfen ↔ öffnen, übernommen hebt verworfen auf', async () => {
  const { mid } = seedPageChat();
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: 'discarded' })).status, 200);
  assert.equal(vorschlagOf(mid).status, 'discarded');
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: null })).status, 200);
  assert.equal(vorschlagOf(mid).status, undefined);

  await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: 'discarded' });
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, {})).status, 200);
  const v = vorschlagOf(mid);
  assert.equal(v.applied, true);
  assert.equal(v.status, undefined, 'Übernehmen hebt „verworfen" auf');
  const conflict = await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: 'discarded' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error_code, 'VORSCHLAG_ALREADY_APPLIED');

  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: false })).status, 200);
  assert.equal(vorschlagOf(mid).applied, undefined, 'Rückgängig nimmt applied zurück');
});

test('PATCH …/vorschlag/:idx/applied mit bearbeitetem Ersatz: ersatz neu, KI-Text als ersatz_ki', async () => {
  const { mid } = seedPageChat();
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: true, ersatz: '   ' })).status, 400);
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: false, ersatz: 'X' })).status, 400);
  assert.equal(vorschlagOf(mid).applied, undefined, 'ungültiger Ersatz schreibt nichts');

  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: true, ersatz: 'Unser' })).status, 200);
  let v = vorschlagOf(mid);
  assert.equal(v.applied, true);
  assert.equal(v.ersatz, 'Unser');
  assert.equal(v.ersatz_ki, 'Mein');

  // Rückgängig + zweite Bearbeitung: ersatz_ki bleibt der ursprüngliche KI-Text.
  await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: false });
  await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/applied`, { applied: true, ersatz: 'Euer' });
  v = vorschlagOf(mid);
  assert.equal(v.ersatz, 'Euer');
  assert.equal(v.ersatz_ki, 'Mein');
});

test('PATCH …/vorschlag/:idx/status: ungültiger Status 400, fremde Nachricht 404', async () => {
  const { mid } = seedPageChat(OTHER);
  assert.equal((await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: 'applied' })).status, 400);
  const r = await srv.api('PATCH', `/chat/message/${mid}/vorschlag/0/status`, { status: 'discarded' });
  assert.equal(r.status, 404);
  assert.equal(vorschlagOf(mid).status, undefined);
});

test('POST /jobs/chat: message ohne String-Typ → 400 statt 500', async () => {
  const { sid } = seedPageChat();
  for (const message of [42, { x: 1 }, ['a'], null]) {
    const r = await srv.api('POST', '/jobs/chat', { session_id: sid, message });
    assert.equal(r.status, 400, `message=${JSON.stringify(message)}`);
    assert.equal(r.json.error_code, 'SESSION_ID_MSG_REQUIRED');
  }
});

test('GET /chat/sessions/:page_id: vollständige Liste (kein 20er-Deckel), Preview gekappt', async () => {
  for (let i = 0; i < 25; i++) seedPageChat();
  db.prepare(`UPDATE chat_messages SET content = ?`).run('x'.repeat(500));
  const r = await srv.api('GET', `/chat/sessions/${MY_PAGE}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.length, 25);
  assert.ok(r.json.every(s => s.preview.length <= 200));
});

test('GET /chat/sessions/:page_id: ohne Buchzugriff 403 — auch für eigene Sessions', async () => {
  seedPageChat();
  // Zugriff entzogen: die eigenen Sessions (inkl. Preview) bleiben verborgen.
  db.prepare('DELETE FROM book_access WHERE book_id = ? AND user_email = ?').run(MY_BOOK, ME);
  const r = await srv.api('GET', `/chat/sessions/${MY_PAGE}`);
  assert.equal(r.status, 403);
  assert.ok(!Array.isArray(r.json));
  // Fremde Seite: 403, unbekannte Seite: 404, ungültige ID: 400.
  assert.equal((await srv.api('GET', `/chat/sessions/${FOREIGN_PAGE}`)).status, 403);
  assert.equal((await srv.api('GET', '/chat/sessions/999999')).status, 404);
  assert.equal((await srv.api('GET', '/chat/sessions/abc')).status, 400);
});

// ── OpenThesaurus-Proxy ─────────────────────────────────────────────────────

// Fängt nur Anfragen an openthesaurus.de ab; die Test-Requests an den lokalen
// Server laufen über denselben globalen fetch weiter.
async function withThesaurusStub(status, fn) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://www.openthesaurus.de/')) {
      calls.push(String(url));
      return new Response('{}', { status, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, opts);
  };
  require('../../lib/openthesaurus')._resetCache();
  try { return await fn(calls); } finally { globalThis.fetch = realFetch; }
}

test('GET /openthesaurus/synonyms: fremdes Buch → 403, keine Anfrage an OpenThesaurus', async () => {
  await withThesaurusStub(200, async (calls) => {
    const r = await srv.api('GET', `/openthesaurus/synonyms?word=Haus&book_id=${FOREIGN_BOOK}`);
    assert.equal(r.status, 403);
    assert.equal(r.json.error_code, 'NO_BOOK_ACCESS');
    assert.equal(calls.length, 0);
  });
});

test('GET /openthesaurus/synonyms: Ausfall von OpenThesaurus → 502 THESAURUS_UNAVAILABLE', async () => {
  await withThesaurusStub(503, async (calls) => {
    const r = await srv.api('GET', `/openthesaurus/synonyms?word=Haus&book_id=${MY_BOOK}`);
    assert.equal(r.status, 502);
    assert.equal(r.json.error_code, 'THESAURUS_UNAVAILABLE');
    assert.equal(calls.length, 1);
  });
});

// Antwortet für jedes Suchwort mit einem festen Synset.
async function withThesaurusBody(body, fn) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://www.openthesaurus.de/')) {
      calls.push(String(url));
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, opts);
  };
  require('../../lib/openthesaurus')._resetCache();
  try { return await fn(calls); } finally { globalThis.fetch = realFetch; }
}

test('GET /openthesaurus/synonyms: überlanges «Wort» → leere Liste ohne Anfrage nach aussen', async () => {
  await withThesaurusStub(200, async (calls) => {
    const r = await srv.api('GET', `/openthesaurus/synonyms?word=${'a'.repeat(121)}&book_id=${MY_BOOK}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.synonyme, []);
    assert.equal(calls.length, 0);
  });
});

test('GET /openthesaurus/synonyms: Schweizer Buch ohne ß → Treffer auf ss, Doppel fallen weg', async () => {
  const { _clearMemo } = require('../../lib/swiss-spelling-book');
  db.prepare(`INSERT INTO book_settings (book_id, language, region, updated_at) VALUES (?, 'de', 'CH', ?)
              ON CONFLICT(book_id) DO UPDATE SET language = 'de', region = 'CH'`).run(MY_BOOK, NOW);
  _clearMemo();
  try {
    await withThesaurusBody({ synsets: [{ terms: [
      { term: 'gross' }, { term: 'groß' }, { term: 'riesig' }, { term: 'mächtig', level: 'gehoben' },
      { term: 'gewaltig' }, { term: 'gross' },
    ] }, { terms: [{ term: 'gross' }, { term: 'Größe', level: 'veraltet; gemäß Duden' }] }] }, async () => {
      const r = await srv.api('GET', `/openthesaurus/synonyms?word=gross&book_id=${MY_BOOK}`);
      assert.equal(r.status, 200);
      const words = r.json.synonyme.map(s => s.wort);
      assert.ok(!words.some(w => /ß/.test(w)), `kein ß: ${words}`);
      assert.ok(!words.includes('gross'), 'Suchwort fällt auch nach der Umschreibung heraus');
      assert.deepEqual(words, ['riesig', 'mächtig', 'gewaltig', 'Grösse']);
      assert.equal(r.json.synonyme[3].hinweis, 'veraltet; gemäss Duden');
      assert.equal(r.json.synonyme[3].gruppe, 1);
    });
  } finally {
    db.prepare('DELETE FROM book_settings WHERE book_id = ?').run(MY_BOOK);
    _clearMemo();
  }
});
