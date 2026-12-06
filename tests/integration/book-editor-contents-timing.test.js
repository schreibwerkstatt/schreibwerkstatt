'use strict';
// GET /book-editor/:book_id/contents: Antwort wie gehabt (Kapitel + Abschnitte
// in Lesereihenfolge) und genau EINE Messzeile je Aufruf — Abschnitte, Grösse
// roh/gesendet, Server-Schritte, Übertragung. Die Zeile trennt Server- von
// Leitungszeit bei grossen Büchern (Prod: 2600 Abschnitte, bis 29 s).

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let db;
let server;
let baseUrl;
let logger;
const lines = [];
let origInfo;

const ME = 'bucheditor-timing@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  logger = require('../../logger');
  origInfo = logger.info.bind(logger);
  logger.info = (msg, ...rest) => { lines.push(String(msg)); return origInfo(msg, ...rest); };
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: ME } }; next(); });
  app.use('/book-editor', require('../../routes/book-editor'));
  await new Promise((resolve, reject) => {
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
    server.on('error', reject);
  });
});

test.after(() => {
  logger.info = origInfo;
  if (server) server.close();
  ctx.cleanup();
});

function seed(bookId) {
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
    .run(bookId, 'Timing', NOW, NOW);
  require('../../db/book-access').grantAccess(bookId, ME, 'owner', ME);
  const ch = db.prepare(`
    INSERT INTO chapters (book_id, chapter_name, position, parent_chapter_id, updated_at) VALUES (?, 'Eins', 0, NULL, ?)
  `).run(bookId, NOW).lastInsertRowid;
  const pg = (name, html) => db.prepare(`
    INSERT INTO pages (book_id, chapter_id, page_name, body_html, position, updated_at, local_updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(bookId, ch, name, html, NOW, NOW).lastInsertRowid;
  const p1 = pg('Erster', '<p>Alpha</p>');
  const p2 = pg('Zweiter', '<p>Beta</p>');
  require('../../db/book-order').putOrder(bookId, [
    { type: 'chapter', id: ch, children: [{ type: 'page', id: p1 }, { type: 'page', id: p2 }] },
  ], ME);
  return { ch, p1, p2 };
}

test('contents: Antwort unverändert, eine Messzeile mit Server- und Übertragungszeit', async () => {
  const bookId = 9801;
  const s = seed(bookId);
  lines.length = 0;

  const res = await fetch(`${baseUrl}/book-editor/${bookId}/contents`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const json = await res.json();
  assert.equal(json.bookId, bookId);
  assert.equal(json.missing, 0);
  assert.deepEqual(json.chapters, [{ id: s.ch, name: 'Eins', parentId: null }]);
  assert.deepEqual(json.pages.map(p => [p.pageId, p.pageName, p.chapterName, p.html]), [
    [s.p1, 'Erster', 'Eins', '<p>Alpha</p>'],
    [s.p2, 'Zweiter', 'Eins', '<p>Beta</p>'],
  ]);

  // `finish` kann knapp nach dem Body beim Client feuern.
  for (let i = 0; i < 50 && !lines.some(l => l.startsWith('book-editor/contents')); i++) {
    await new Promise(r => setTimeout(r, 10));
  }
  const timing = lines.filter(l => l.startsWith('book-editor/contents'));
  assert.equal(timing.length, 1, `genau eine Messzeile erwartet, bekommen: ${JSON.stringify(timing)}`);
  assert.match(timing[0], new RegExp(
    `^book-editor/contents Buch ${bookId}: 2 Abschnitte, 1 Kapitel, `
    + '\\d+\\.\\d MB roh / \\d+\\.\\d MB gesendet · Baum \\d+ms · Bodies \\d+ms · JSON \\d+ms · '
    + 'Übertragung \\d+ms \\(gesamt \\d+ms\\)$',
  ));
});
