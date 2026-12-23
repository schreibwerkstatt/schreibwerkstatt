'use strict';
// Regal-Route «Meine Buecher» (routes/mybooks.js): was GET /me/books aus den
// drei Quellen zusammensetzt (book_access, book_shelf + Kennzahlen,
// book_settings, Content-Store) und wo die ACL-Grenze liegt.
// Die Kennzahlen-SQL selbst prueft tests/unit/book-shelf.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const { ensureBookSettingsRow, setBookIsFinished } = require('../../db/book-settings');
const contentStore = require('../../lib/content-store');

const ME = 'regal-route@test.dev';
const OTHER = 'regal-fremd@test.dev';
let server, baseUrl;
let sessionUser = ME;
let ownBook, sharedBook, foreignBook;

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Regal' });
  appUsers.createUser({ email: OTHER, displayName: 'Fremd' });

  ownBook = await contentStore.createBook({ name: 'Eigenes', owner_email: ME }, null);
  bookAccess.grantAccess(ownBook.id, ME, 'owner', ME);
  const ch1 = await contentStore.createChapter({ book_id: ownBook.id, name: 'Eins' }, null);
  await contentStore.createChapter({ book_id: ownBook.id, name: 'Zwei' }, null);
  await contentStore.createPage({ book_id: ownBook.id, chapter_id: ch1.id, name: 'A', html: '<p>Text.</p>' }, null);
  ensureBookSettingsRow(ownBook.id, ME);
  setBookIsFinished(ownBook.id, true);
  db.prepare('UPDATE book_settings SET goal_target_chars = ?, goal_deadline = ? WHERE book_id = ?')
    .run(150000, '2027-03-31', ownBook.id);

  sharedBook = await contentStore.createBook({ name: 'Mitgelesen', owner_email: OTHER }, null);
  bookAccess.grantAccess(sharedBook.id, OTHER, 'owner', OTHER);
  bookAccess.grantAccess(sharedBook.id, ME, 'lektor', OTHER);

  foreignBook = await contentStore.createBook({ name: 'Fremd', owner_email: OTHER }, null);
  bookAccess.grantAccess(foreignBook.id, OTHER, 'owner', OTHER);

  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => {
      req.session = sessionUser ? { user: { email: sessionUser } } : {};
      next();
    });
    app.use('/me/books', require('../../routes/mybooks'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});

test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

async function getShelf() {
  const res = await fetch(`${baseUrl}/me/books`);
  assert.equal(res.status, 200);
  const body = await res.json();
  return new Map(body.books.map(b => [b.book_id, b]));
}

test('GET: nur Buecher mit Zugriff, Rolle je Buch', async () => {
  const shelf = await getShelf();
  assert.ok(shelf.has(ownBook.id));
  assert.ok(shelf.has(sharedBook.id), 'mitgelesenes Buch gehoert ins Regal');
  assert.equal(shelf.has(foreignBook.id), false, 'ohne book_access nicht sichtbar');
  assert.equal(shelf.get(ownBook.id).role, 'owner');
  assert.equal(shelf.get(sharedBook.id).role, 'lektor');
});

test('GET: Kapitelzahl live, ohne Tages-Snapshot', async () => {
  const n = db.prepare('SELECT COUNT(*) AS n FROM book_stats_history WHERE book_id = ?').get(ownBook.id).n;
  assert.equal(n, 0, 'Vorbedingung: kein Snapshot');
  const shelf = await getShelf();
  assert.equal(shelf.get(ownBook.id).chapters, 2);
  assert.equal(shelf.get(sharedBook.id).chapters, 0);
});

test('GET: Fertig-Status und Schreibziel aus book_settings, Defaults ohne Zeile', async () => {
  const shelf = await getShelf();
  const own = shelf.get(ownBook.id);
  assert.equal(own.is_finished, 1);
  assert.equal(own.goal_target_chars, 150000);
  assert.equal(own.goal_deadline, '2027-03-31');
  const shared = shelf.get(sharedBook.id);
  assert.equal(shared.is_finished, 0);
  assert.equal(shared.goal_target_chars, null);
});

test('PUT: Anheften wirkt in GET, Teil-Update laesst Archiv stehen', async () => {
  const put = (body) => fetch(`${baseUrl}/me/books/${sharedBook.id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal((await put({ archived: true })).status, 200);
  assert.equal((await put({ pinned: true })).status, 200);
  const row = (await getShelf()).get(sharedBook.id);
  assert.equal(row.pinned, true);
  assert.equal(row.archived, true, 'pinned-Update beruehrt archived nicht');
  assert.equal((await put({})).status, 400);
});

test('PUT: fremdes Buch ist gesperrt, ohne Session 401', async () => {
  const res = await fetch(`${baseUrl}/me/books/${foreignBook.id}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }),
  });
  assert.ok(res.status === 403 || res.status === 404, `Status ${res.status}`);
  sessionUser = null;
  try {
    assert.equal((await fetch(`${baseUrl}/me/books`)).status, 401);
  } finally {
    sessionUser = ME;
  }
});
