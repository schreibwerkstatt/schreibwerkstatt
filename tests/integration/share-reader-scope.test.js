'use strict';
// Öffentliche Share-Leseansicht: Scope, Datensparsamkeit, Lebensdauer.
//
//   - Lesetiefe-Beacon nimmt nur Kapitel aus dem Scope des Links an
//   - Buch-Share liefert keine Bilder ausgeschlossener Kapitel
//   - Owner-API gibt weder reader_token noch reader_email noch ip_hash heraus
//   - Review-Link: /reader-name behält den beanspruchten Namen, nur die Mail ändert sich
//   - Leser-Resolve verrät den Status fremder Kommentare nicht (404 statt 409)
//   - leeres Buch → leere Leseansicht statt 404
//   - expires_at wird als ISO gespeichert
//   - viewId ist signiert: Beacons mit nackter/fremder ID schreiben nichts
//   - /threads beantwortet einen unveränderten Stand mit 304
//   - 410-Seite mit no-store
//   - Render-Cache: zweiter Aufruf lädt den Inhalt nicht neu, Änderung schon
//   - Leser-Aktionen (Namen, Bearbeiten, Löschen, Erledigen) sind gedrosselt
//
// Fährt den echten Share-Router unter Express hoch; die Fake-Session liefert den User.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('share-reader-scope');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const sl = require('../../db/share-links');
const rateLimit = require('../../lib/share-ratelimit');
const contentStore = require('../../lib/content-store');
const renderCache = require('../../lib/share-render-cache');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'owner@scope.test';
const BOOK = 7701;
const OTHER_BOOK = 7702;
const EMPTY_BOOK = 7703;
const NOW = '2026-01-01T00:00:00.000Z';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const RT = 'rLeserToken001';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let srv;
let CH_IN, CH_OUT, CH_FOREIGN, PAGE_IN, PAGE_OUT;

const anon = (method, p, body, headers = {}) => srv.api(method, p, body, { as: null, headers: { 'User-Agent': UA, ...headers } });
const config = (html) => JSON.parse(html.match(/<script id="share-config" type="application\/json">([\s\S]*?)<\/script>/)[1]);

test.before(async () => {
  if (!appUsers.getUser(OWNER)) appUsers.createUser({ email: OWNER, displayName: 'Olga Owner' });
  seedBook({ id: BOOK, name: 'Buch', user: OWNER, role: 'owner', now: NOW });
  seedBook({ id: OTHER_BOOK, name: 'Fremdes Buch', user: null, now: NOW });
  seedBook({ id: EMPTY_BOOK, name: 'Leeres Buch', user: OWNER, role: 'owner', now: NOW });
  const ch = (book, name, pos, excluded = 0) => db.prepare(
    'INSERT INTO chapters (book_id, chapter_name, position, updated_at, excluded) VALUES (?, ?, ?, ?, ?)'
  ).run(book, name, pos, NOW, excluded).lastInsertRowid;
  CH_IN = ch(BOOK, 'Drin', 0);
  CH_OUT = ch(BOOK, 'Entwurf', 1, 1);
  CH_FOREIGN = ch(OTHER_BOOK, 'Geheimes Kapitel', 0);
  const pg = (chapter, name, html) => db.prepare(
    'INSERT INTO pages (book_id, chapter_id, page_name, position, updated_at, body_html) VALUES (?, ?, ?, 0, ?, ?)'
  ).run(BOOK, chapter, name, NOW, html).lastInsertRowid;
  PAGE_IN = pg(CH_IN, 'Sichtbar', '<p data-bid="aa11aa11aa11aa11">Der Hund bellt laut.</p>');
  PAGE_OUT = pg(CH_OUT, 'Versteckt', '<p data-bid="bb22bb22bb22bb22">Geheimer Entwurf.</p>');
  srv = await startApp({ user: OWNER, mount: (app) => { app.use('/share', require('../../routes/share')); } });
});
test.after(() => srv.close());

test.beforeEach(() => {
  rateLimit._resetAll();
  renderCache._reset();
  for (const t of ['share_link_reviewers', 'share_view_sections', 'share_feedback', 'share_comments', 'share_views', 'share_links']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

const bookLink = (extra = {}) => sl.createShareLink({ kind: 'book', bookId: BOOK, ownerEmail: OWNER, ...extra });

async function openView(token) {
  const r = await anon('GET', `/share/${token}`);
  assert.equal(r.status, 200, r.text.slice(0, 200));
  return config(r.text);
}

test('Lesetiefe: Kapitel ausserhalb des Scopes (fremdes Buch, ausgeschlossen) werden verworfen', async () => {
  const link = bookLink();
  const { viewId } = await openView(link.token);
  await anon('POST', `/share/${link.token}/read-depth`, {
    viewId, maxScrollPct: 50,
    chapters: [{ chapterId: CH_IN, pct: 40 }, { chapterId: CH_OUT, pct: 90 }, { chapterId: CH_FOREIGN, pct: 100 }],
  });
  const stored = db.prepare('SELECT chapter_id FROM share_view_sections ORDER BY chapter_id').all().map(r => r.chapter_id);
  assert.deepEqual(stored, [CH_IN]);

  // Altbestand (vor dem Fix geschrieben): die Auswertung filtert trotzdem aufs Buch.
  const rawView = Number(String(viewId).split('.')[0]);
  db.prepare('INSERT INTO share_view_sections (view_id, chapter_id, depth_pct) VALUES (?, ?, 100)').run(rawView, CH_FOREIGN);
  const r = await srv.api('GET', `/share/api/links/${link.token}/read-depth`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.chapters.map(c => c.chapter_name), ['Drin']);
});

test('Buch-Share: Bild eines ausgeschlossenen Kapitels → 404, eingeschlossenes → 200', async () => {
  const { insertPageImage } = require('../../db/page-images');
  const inId = insertPageImage({ pageId: PAGE_IN, mime: 'image/png', image: PNG });
  const outId = insertPageImage({ pageId: PAGE_OUT, mime: 'image/png', image: PNG });
  const link = bookLink();
  assert.equal((await anon('GET', `/share/${link.token}/page-image/${inId}`)).status, 200);
  assert.equal((await anon('GET', `/share/${link.token}/page-image/${outId}`)).status, 404);
});

const LEAKS = ['reader_token', 'reader_email', 'ip_hash'];
function assertNoLeak(rows, where) {
  for (const row of [].concat(rows)) {
    for (const k of LEAKS) assert.ok(!(k in row), `${where}: Feld ${k} darf nicht ausgeliefert werden`);
  }
}

test('Owner-API liefert keine Leser-Geheimnisse', async () => {
  const link = sl.createShareLink({ kind: 'page', pageId: PAGE_IN, bookId: BOOK, ownerEmail: OWNER, mode: 'review' });
  const root = sl.insertComment({
    token: link.token, readerToken: RT, readerEmail: 'leser@x.test', body: 'Frage', ipHash: 'abc',
    anchorBid: 'aa11aa11aa11aa11', anchorQuote: 'bellt laut', suggestion: 'kläfft',
  });
  let r = await srv.api('GET', `/share/api/links/${link.token}/comments`);
  assert.equal(r.status, 200);
  assertNoLeak(r.json, 'links/:token/comments');
  assert.equal(r.json[0].body, 'Frage');

  r = await srv.api('GET', `/share/api/book-comments/${BOOK}`);
  assert.equal(r.status, 200);
  assertNoLeak(r.json, 'book-comments');

  r = await srv.api('POST', `/share/api/links/${link.token}/comments`, { parent_id: root.id, body: 'Antwort' });
  assert.equal(r.status, 200);
  assertNoLeak(r.json, 'Owner-Antwort');

  r = await srv.api('PATCH', `/share/api/comments/${root.id}/suggestion`, { state: 'rejected' });
  assert.equal(r.status, 200, r.text);
  assertNoLeak(r.json.comment, 'Vorschlags-Entscheid');
  assert.equal(r.json.comment.suggestion_state, 'rejected');
});

test('Review-Link: /reader-name behält den beanspruchten Namen, übernimmt die Mail', async () => {
  const r0 = await srv.api('POST', '/share/api/links', { kind: 'page', page_id: PAGE_IN, mode: 'review', reviewers: ['Anna'] });
  const link = r0.json;
  const anna = link.review.reviewers[0];
  await anon('POST', `/share/${link.token}/review/claim`, { reader_token: RT, reviewer_id: anna.id });
  await anon('POST', `/share/${link.token}/comment`, { body: 'Hallo', reader_token: RT });
  const r = await anon('POST', `/share/${link.token}/reader-name`, { reader_token: RT, reader_name: 'Ben', reader_email: 'anna@x.test' });
  assert.equal(r.status, 200);
  const row = db.prepare('SELECT reader_name, reader_email FROM share_comments WHERE share_token = ?').get(link.token);
  assert.equal(row.reader_name, 'Anna');
  assert.equal(row.reader_email, 'anna@x.test');
});

test('Leser-Resolve: fremder Kommentar mit offenem Vorschlag → 404, eigener → 409', async () => {
  const link = sl.createShareLink({ kind: 'page', pageId: PAGE_IN, bookId: BOOK, ownerEmail: OWNER, mode: 'review' });
  const other = sl.createShareLink({ kind: 'page', pageId: PAGE_IN, bookId: BOOK, ownerEmail: OWNER, mode: 'review' });
  const c = sl.insertComment({ token: other.token, readerToken: 'rFremd000001', body: 'x', anchorBid: 'aa11aa11aa11aa11', anchorQuote: 'bellt', suggestion: 'kläfft' });
  let r = await anon('PATCH', `/share/${link.token}/comment/${c.id}/resolve`, { reader_token: RT, resolved: true });
  assert.equal(r.status, 404);
  r = await anon('PATCH', `/share/${other.token}/comment/${c.id}/resolve`, { reader_token: 'rFremd000001', resolved: true });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'SUGGESTION_OPEN');
});

test('Leeres Buch: Buch-Share zeigt eine leere Leseansicht statt 404', async () => {
  const link = sl.createShareLink({ kind: 'book', bookId: EMPTY_BOOK, ownerEmail: OWNER });
  const r = await anon('GET', `/share/${link.token}`);
  assert.equal(r.status, 200);
  assert.match(r.text, /Leeres Buch/);
});

test('expires_at wird als ISO-Zeitstempel gespeichert (Anlegen und Ändern)', async () => {
  let r = await srv.api('POST', '/share/api/links', { kind: 'page', page_id: PAGE_IN, expires_at: '2099-03-04' });
  assert.equal(r.status, 200);
  const token = r.json.token;
  assert.equal(sl.getShareLinkByToken(token).expires_at, '2099-03-04T00:00:00.000Z');
  r = await srv.api('PATCH', `/share/api/links/${token}`, { expires_at: 'March 5, 2099 10:00 UTC' });
  assert.equal(r.status, 200);
  assert.equal(sl.getShareLinkByToken(token).expires_at, '2099-03-05T10:00:00.000Z');
});

test('viewId ist signiert: nackte oder fremde ID schreibt nichts, die eigene schon', async () => {
  const link = bookLink();
  const other = bookLink();
  const { viewId } = await openView(link.token);
  assert.equal(typeof viewId, 'string');
  const raw = Number(viewId.split('.')[0]);
  const dur = () => db.prepare('SELECT duration_ms FROM share_views WHERE id = ?').get(raw).duration_ms;

  await anon('POST', `/share/${link.token}/view-duration`, { viewId: raw, durationMs: 1000 });
  assert.equal(dur(), null, 'nackte fortlaufende ID');
  await anon('POST', `/share/${link.token}/view-duration`, { viewId: `${raw}.deadbeefdeadbeef`, durationMs: 1000 });
  assert.equal(dur(), null, 'gefälschte Signatur');
  const { viewId: otherKey } = await openView(other.token);
  await anon('POST', `/share/${link.token}/view-duration`, { viewId: otherKey, durationMs: 1000 });
  assert.equal(db.prepare('SELECT duration_ms FROM share_views WHERE id = ?').get(Number(otherKey.split('.')[0])).duration_ms, null,
    'Schlüssel eines anderen Links');

  await anon('POST', `/share/${link.token}/view-duration`, { viewId, durationMs: 1000 });
  assert.equal(dur(), 1000);
  await anon('POST', `/share/${link.token}/read-depth`, { viewId, maxScrollPct: 70 });
  assert.equal(db.prepare('SELECT max_scroll_pct FROM share_views WHERE id = ?').get(raw).max_scroll_pct, 70);
});

test('/threads: unveränderter Stand → 304 auf If-None-Match', async () => {
  const link = bookLink();
  sl.insertComment({ token: link.token, readerToken: RT, body: 'Hallo' });
  const a = await anon('GET', `/share/${link.token}/threads?rt=${RT}`);
  assert.equal(a.status, 200);
  const etag = a.headers.get('etag');
  assert.ok(etag, 'ETag gesetzt');
  assert.doesNotMatch(a.headers.get('cache-control') || '', /no-store/);
  // Node-fetch haengt bei manuellem If-None-Match sonst `Cache-Control: no-cache`
  // an (Fetch-Spec) — die Browser-Revalidierung tut das nicht.
  const reval = { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' };
  const b = await anon('GET', `/share/${link.token}/threads?rt=${RT}`, undefined, reval);
  assert.equal(b.status, 304);
  sl.insertComment({ token: link.token, readerToken: RT, body: 'Neu' });
  const c = await anon('GET', `/share/${link.token}/threads?rt=${RT}`, undefined, reval);
  assert.equal(c.status, 200);
});

test('410-Seite trägt no-store', async () => {
  const link = bookLink();
  db.prepare('UPDATE share_links SET revoked_at = ? WHERE token = ?').run(NOW, link.token);
  const r = await anon('GET', `/share/${link.token}`);
  assert.equal(r.status, 410);
  assert.match(r.headers.get('cache-control') || '', /no-store/);
});

test('Render-Cache: zweiter Aufruf lädt den Inhalt nicht neu, eine Änderung schon', async () => {
  const link = bookLink();
  const orig = contentStore.loadPagesBatch;
  let loads = 0;
  contentStore.loadPagesBatch = async (...a) => { loads++; return orig(...a); };
  try {
    await openView(link.token);
    await openView(link.token);
    assert.equal(loads, 1, 'zweiter Aufruf aus dem Cache');
    db.prepare('UPDATE pages SET body_html = ?, updated_at = ? WHERE page_id = ?')
      .run('<p data-bid="aa11aa11aa11aa11">Die Katze schnurrt.</p>', '2026-02-02T00:00:00.000Z', PAGE_IN);
    const r = await anon('GET', `/share/${link.token}`);
    assert.equal(loads, 2, 'geänderter Abschnitt → neu gerendert');
    assert.match(r.text, /Die Katze schnurrt/);
  } finally {
    contentStore.loadPagesBatch = orig;
    db.prepare('UPDATE pages SET body_html = ?, updated_at = ? WHERE page_id = ?')
      .run('<p data-bid="aa11aa11aa11aa11">Der Hund bellt laut.</p>', NOW, PAGE_IN);
  }
});

test('Leser-Aktionen sind gedrosselt (429)', async () => {
  const link = bookLink();
  let last;
  for (let i = 0; i <= rateLimit.ACTION_MAX_PER_WINDOW; i++) {
    last = await anon('POST', `/share/${link.token}/reader-name`, { reader_token: RT, reader_name: `N${i}` });
    if (last.status === 429) break;
  }
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
});
