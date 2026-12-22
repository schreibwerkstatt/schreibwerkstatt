'use strict';
// Integration: Buch-ID und Rechte der /sync/:book_id-Routen (routes/sync.js).
// Die Prüfung liegt allein im `aclParamGuard('editor')` des Routers; die
// Handler lesen `req.bookId`. Geprüft wird, dass Guard-Antworten (400/403) und
// der Normalfall unverändert bleiben.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dummy = require('./_helpers/dummy-book');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'sync-owner@test.dev';
const VIEWER = 'sync-viewer@test.dev';
const BOOK = 141;

let ctx; let srv;

test.before(async () => {
  ctx = bootstrap();
  const { db } = require('../../db/schema');
  const appUsers = require('../../db/app-users');
  const bookAccess = require('../../db/book-access');
  for (const email of [OWNER, VIEWER]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
  dummy.seedDummyBook(ctx.dbSeed, BOOK);
  db.prepare('UPDATE books SET owner_email = ? WHERE book_id = ?').run(OWNER, BOOK);
  bookAccess.grantAccess(BOOK, OWNER, 'owner', OWNER);
  bookAccess.grantAccess(BOOK, VIEWER, 'viewer', OWNER);
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/sync', require('../../routes/sync').router);
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

test('ungültige Buch-ID → 400 INVALID_BOOK_ID (Guard)', async () => {
  for (const path of ['/sync/page-stats/abc', '/sync/pages/0', '/sync/book/-1']) {
    const { status, json } = await srv.api('POST', path);
    assert.equal(status, 400, path);
    assert.equal(json.error_code, 'INVALID_BOOK_ID', path);
  }
});

test('Betrachter → 403', async () => {
  const { status } = await srv.api('POST', `/sync/page-stats/${BOOK}`, {}, { as: VIEWER });
  assert.equal(status, 403);
});

test('Owner: page-stats rechnet für das Buch aus der URL', async () => {
  const { status, json } = await srv.api('POST', `/sync/page-stats/${BOOK}`, {});
  assert.equal(status, 200);
  assert.ok(json.total > 0, 'Dummy-Buch hat Abschnitte');
  assert.ok(Object.keys(json.stats).length > 0);
});
