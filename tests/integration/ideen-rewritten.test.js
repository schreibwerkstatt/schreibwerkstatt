'use strict';
// Integration: GET /ideen/board trägt `rewritten_ids` — offene Abschnitts-Ideen,
// deren Abschnitt seit ihrer Anlage stark umgeschrieben wurde (lib/ideen-rewritten.js).
// Stand bei der Anlage = jüngste Revision bis dahin, sonst die älteste danach.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'rewritten-owner@test.dev';
const BOOK = 9541;
const P_EMPTY = 954101;  // leer bei der Anlage, seither geschrieben
const P_LONG = 954102;   // langer Text, nur ein Satz dazu
const P_NOREV = 954103;  // ohne Revision
const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-02-01T00:00:00.000Z';
const T2 = '2026-03-01T00:00:00.000Z';

const words = (n, w = 'wort') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');

let ctx; let db; let server; let baseUrl; let ideenDb;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  ideenDb = require('../../db/ideen');
  db.prepare("INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, 'Umschreibbuch', ?, ?)").run(BOOK, T0, T0);
  const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?)');
  page.run(P_EMPTY, BOOK, 'Leer', `<p>${words(60)}</p>`, T2);
  page.run(P_LONG, BOOK, 'Lang', `<p>${words(500)} ${words(50, 'neu')}</p>`, T2);
  page.run(P_NOREV, BOOK, 'Ohne', `<p>${words(80)}</p>`, T2);
  const rev = db.prepare(`INSERT INTO page_revisions (page_id, book_id, body_html, chars, words, tok, source, created_at)
                          VALUES (?, ?, ?, 0, 0, 0, 'main', ?)`);
  rev.run(P_EMPTY, BOOK, '<p></p>', T0);
  rev.run(P_LONG, BOOK, `<p>${words(500)}</p>`, T0);
  const appUsers = require('../../db/app-users');
  if (!db.prepare('SELECT 1 FROM app_users WHERE email = ?').get(OWNER)) appUsers.createUser({ email: OWNER, displayName: OWNER });
  require('../../db/book-access').grantAccess(BOOK, OWNER, 'editor', OWNER);

  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: OWNER } }; next(); });
  app.use('/ideen', require('../../routes/ideen'));
  await new Promise((resolve) => {
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});
test.after(() => { if (server) server.close(); ctx.cleanup(); });

const mk = (pageId, status = 'offen') => {
  const id = ideenDb.createIdee({ bookId: BOOK, pageId, userEmail: OWNER, content: `Idee ${pageId}` });
  db.prepare('UPDATE ideen SET created_at = ?, status = ? WHERE id = ?').run(T1, status, id);
  return id;
};

test('board: rewritten_ids nennt nur offene Ideen an stark umgeschriebenen Abschnitten', async () => {
  const empty = mk(P_EMPTY);
  const emptyDone = mk(P_EMPTY, 'erledigt');
  const long = mk(P_LONG);
  const norev = mk(P_NOREV);
  const r = await fetch(`${baseUrl}/ideen/board?book_id=${BOOK}`);
  assert.equal(r.status, 200);
  const json = await r.json();
  assert.ok(Array.isArray(json.rewritten_ids));
  assert.ok(json.rewritten_ids.includes(empty), 'leerer Abschnitt, seither geschrieben');
  assert.ok(!json.rewritten_ids.includes(emptyDone), 'erledigte Idee zählt nicht');
  assert.ok(!json.rewritten_ids.includes(long), '10 % in langem Abschnitt ist kein Umschreiben');
  assert.ok(!json.rewritten_ids.includes(norev), 'ohne Revision kein Signal');
});
