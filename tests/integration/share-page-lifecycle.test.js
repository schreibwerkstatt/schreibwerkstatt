'use strict';
// Leser-Links und Kommentare, wenn sich ihr Abschnitt oder ihr Ersteller ändert
// (docs/share-link.md «Löschen des Abschnitts»):
//   - Abschnitt löschen → Link für Leser tot, in keiner Liste; Wiederherstellen
//     bringt ihn samt Kommentaren, Reviewern und Aufrufen zurück
//   - Abschnitt teilen → die Zählung folgt dem Block in den neuen Abschnitt
//   - Konto des Erstellers gelöscht → Link geht widerrufen an den Buch-Besitzer,
//     Autor-Antworten bleiben als solche erkennbar

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('../unit/_helpers/tmp-db');

useTmpDb('share-page-lifecycle');
process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'error';

const { db } = require('../../db/connection');
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const contentStore = require('../../lib/content-store');
const rateLimit = require('../../lib/share-ratelimit');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const OWNER = 'owner@life.test';
const EDITOR = 'editor@life.test';
const RT = 'rLifecycle0001';
const BID1 = 'aaaa0001aaaa0001';
const BID2 = 'aaaa0002aaaa0002';
const NOW = '2026-01-01T00:00:00.000Z';
let srv;
let nextBook = 9100;

test.before(async () => {
  for (const [email, name] of [[OWNER, 'Olga'], [EDITOR, 'Emil']]) if (!appUsers.getUser(email)) appUsers.createUser({ email, displayName: name });
  srv = await startApp({ user: OWNER, mount: (app) => { app.use('/share', require('../../routes/share')); } });
});
test.after(() => srv.close());
test.beforeEach(() => rateLimit._resetAll());

function book() {
  const id = nextBook++;
  seedBook({ id, name: 'B' + id, user: OWNER, role: 'owner', now: NOW });
  const pageId = id * 10;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html) VALUES (?, ?, 'Szene', 0, ?, ?)`)
    .run(pageId, id, NOW, `<p data-bid="${BID1}">Der Hund bellt laut.</p><p data-bid="${BID2}">Die Katze schläft.</p>`);
  return { id, pageId };
}
async function link(pageId, as) {
  const r = await srv.api('POST', '/share/api/links', { kind: 'page', page_id: pageId, mode: 'review', reviewers: ['Anna'] }, as ? { as } : undefined);
  assert.equal(r.status, 200, r.text);
  return r.json;
}
async function comment(token, bid, quote) {
  const r = await srv.api('POST', `/share/${token}/comment`,
    { body: 'Hm', reader_token: RT, anchor_bid: bid, anchor_quote: quote, anchor_start: 0, anchor_end: quote.length }, { as: null });
  assert.equal(r.status, 200, r.text);
  return r.json.comment.id;
}
const links = async (bookId) => (await srv.api('GET', `/share/api/links?book_id=${bookId}`)).json;

test('Abschnitt löschen und wiederherstellen: der Link kommt mit allem zurück', async () => {
  const b = book();
  const l = await link(b.pageId);
  await comment(l.token, BID1, 'Der Hund');

  const usage = await srv.api('GET', `/share/api/usage?kind=page&id=${b.pageId}`);
  assert.deepEqual(usage.json, { links: 1, comments: 1 });

  await contentStore.deletePage(b.pageId, null, { deletedBy: OWNER });
  assert.equal((await srv.api('GET', `/share/${l.token}/threads`, null, { as: null })).status, 410);
  assert.deepEqual(await links(b.id), []);
  assert.deepEqual((await srv.api('GET', `/share/api/book-comments/${b.id}`)).json, []);
  const [entry] = contentStore.listPageTrash(b.id);
  assert.equal(entry.share_links, 1);

  const back = await contentStore.restoreDeletedPage(entry.id, b.id, null);
  const [row] = await links(b.id);
  assert.equal(row.token, l.token);
  assert.equal(row.page_id, back.id);
  assert.equal(row.comment_count, 1);
  assert.deepEqual(row.review.reviewers.map(r => r.name), ['Anna']);
  const counts = (await srv.api('GET', `/share/api/page-comment-counts?book_id=${b.id}`)).json;
  assert.deepEqual(counts, { [back.id]: 1 });
  assert.equal((await srv.api('GET', `/share/${l.token}/threads`, null, { as: null })).json.comments.length, 1);
});

test('Abschnitt teilen: der Kommentar zählt beim neuen Abschnitt', async () => {
  const b = book();
  const l = await link(b.pageId);
  await comment(l.token, BID2, 'Die Katze');
  const { updated_at: stamp, html } = await contentStore.loadPage(b.pageId);
  const cut = html.indexOf(`<p data-bid="${BID2}"`);
  const { tail } = await contentStore.splitPage(b.pageId, {
    headHtml: html.slice(0, cut), tailHtml: html.slice(cut), tailName: 'Zweite', expectedUpdatedAt: stamp,
  }, null);
  const counts = (await srv.api('GET', `/share/api/page-comment-counts?book_id=${b.id}`)).json;
  assert.deepEqual(counts, { [tail.id]: 1 });
  // Die Leiste des alten Abschnitts hielte die Stelle sonst für gelöscht.
  const [row] = (await srv.api('GET', `/share/api/book-comments/${b.id}`)).json;
  assert.equal(row.anchor_page_id, tail.id);
});

test('Konto des Erstellers gelöscht: Kommentare bleiben beim Buch, Autor-Antwort bleibt Autor-Antwort', async () => {
  const b = book();
  bookAccess.grantAccess(b.id, EDITOR, 'editor', OWNER);
  const l = await link(b.pageId, EDITOR);
  const id = await comment(l.token, BID1, 'Der Hund');
  await srv.api('POST', `/share/api/links/${l.token}/comments`, { parent_id: id, body: 'Danke' }, { as: EDITOR });

  await require('../../lib/account-delete').deleteAccount(EDITOR);
  const rows = (await srv.api('GET', `/share/api/book-comments/${b.id}`)).json;
  assert.equal(rows.length, 2);
  const reply = rows.find(r => r.parent_id);
  assert.equal(reply.author_email, null);
  assert.equal(reply.is_author, 1);
  const [row] = await links(b.id);
  assert.equal(row.owner_email, OWNER);
  assert.ok(row.revoked_at, 'widerrufen wie beim Entzug des Buchzugriffs');
  const counts = (await srv.api('GET', `/share/api/page-comment-counts?book_id=${b.id}`)).json;
  assert.deepEqual(counts, { [b.pageId]: 1 }, 'die Antwort zählt nicht als Leser-Kommentar');
});

test('Rückfrage-Zahlen: nur mit Schreibrecht', async () => {
  const b = book();
  const r = await srv.api('GET', `/share/api/usage?kind=page&id=${b.pageId}`, null, { as: 'fremd@life.test' });
  assert.ok([403, 404].includes(r.status), String(r.status));
});

test('.swbook: ein geparkter Link samt Kommentaren bleibt draussen, der aktive reist mit', async () => {
  const b = book();
  const parked = await link(b.pageId);
  await comment(parked.token, BID1, 'Der Hund');
  db.prepare("INSERT INTO share_link_reviewers (share_token, name) VALUES (?, 'Geparkte Petra')").run(parked.token);
  db.prepare("INSERT INTO share_feedback (share_token, reader_token, rating, body) VALUES (?, 'rGeparkt0001', 5, 'Geparktes Fazit')").run(parked.token);
  await contentStore.deletePage(b.pageId, null, { deletedBy: OWNER });
  // Antwort aus einem Word-Rücklauf an den Link-Kommentar: ohne ihn wäre sie im
  // Zielbuch ein eigener Kommentar ohne Bezug.
  const imp = Number(db.prepare("INSERT INTO review_imports (book_id, created_by, filename) VALUES (?, ?, 'x.docx')").run(b.id, OWNER).lastInsertRowid);
  db.prepare("INSERT INTO share_comments (import_id, parent_id, reader_name, body) SELECT ?, id, 'L', 'Antwort aus Word' FROM share_comments WHERE share_token = ?").run(imp, parked.token);
  const live = b.pageId + 1;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html) VALUES (?, ?, 'Zwei', 1, ?, ?)`)
    .run(live, b.id, NOW, `<p data-bid="${BID2}">Die Katze schläft.</p>`);
  const kept = await link(live);
  await comment(kept.token, BID2, 'Die Katze');

  const { collectExtras } = require('../../db/book-migration-data');
  const text = JSON.stringify(collectExtras(b.id, { werk: true }, OWNER));
  assert.ok(text.includes('Die Katze'), 'aktiver Link: Kommentar reist mit');
  assert.ok(!text.includes('Der Hund'), 'geparkter Link: nichts davon');
  assert.ok(!text.includes('Geparkt'), 'auch weder Fazit noch Reviewer');
  assert.ok(!text.includes('Antwort aus Word'), 'auch keine Antwort ohne ihre Wurzel');
  const { openThreadsForExport } = require('../../db/review-imports');
  assert.deepEqual(openThreadsForExport(OWNER, b.id, { allLinks: true }).map(t => t.anchor_quote), ['Die Katze'], 'auch nicht im Word-Export');
});

test('Link-Zähler: ein Buch-Link zählt nicht an Abschnitten ausgeschlossener Kapitel', async () => {
  const b = book();
  const ch = b.id * 10 + 5;
  db.prepare(`INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at, excluded) VALUES (?, ?, 'Notizen', 0, ?, 1)`).run(ch, b.id, NOW);
  db.prepare(`INSERT INTO pages (page_id, book_id, chapter_id, page_name, position, updated_at, body_html) VALUES (?, ?, ?, 'Intern', 1, ?, '<p>x</p>')`)
    .run(b.pageId + 1, b.id, ch, NOW);
  const r = await srv.api('POST', '/share/api/links', { kind: 'book', book_id: b.id });
  assert.equal(r.status, 200, r.text);
  const counts = (await srv.api('GET', `/share/api/page-link-counts?book_id=${b.id}`)).json;
  assert.deepEqual(counts, { [b.pageId]: 1 });
});
