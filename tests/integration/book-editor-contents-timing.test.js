'use strict';
// GET /book-editor/:book_id/contents: Antwort wie gehabt (Kapitel + Abschnitte
// in Lesereihenfolge) und genau EINE Messzeile je Aufruf — Abschnitte, Grösse
// roh/gesendet, Server-Schritte, Übertragung. Die Zeile trennt Server- von
// Leitungszeit bei grossen Büchern (Prod: 2600 Abschnitte, bis 29 s).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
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
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/book-editor', require('../../routes/book-editor'));
  } });
});

test.after(async () => {
  logger.info = origInfo;
  await srv?.close();
  ctx.cleanup();
});

function seed(bookId) {
  const { chapterId: ch } = seedBook({ id: bookId, name: 'Timing', user: ME, role: 'owner', chapter: true, chapterName: 'Eins', now: NOW });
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

  const res = await srv.api('GET', `/book-editor/${bookId}/contents`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/);
  const json = res.json;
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

// Das ganze Buch in EINEM JSON.stringify hielt bei 16 MB jeden anderen User rund
// 200 ms an (npm run perf:server). Gelesen wird roh: das Parsen der Antwort liefe hier
// im selben Prozess und verfälschte die Pause.
test('contents: grosses Buch in kurzen Stücken, ETag und 304 bleiben', async () => {
  const bookId = 9802;
  const { chapterId } = seedBook({ id: bookId, name: 'Gross', user: ME, role: 'owner', chapter: true, chapterName: 'Eins', now: NOW });
  const html = '<p>Er sagte: \"Grüezi\" und ging.</p>'.repeat(300);
  const ins = db.prepare(`INSERT INTO pages (book_id, chapter_id, page_name, body_html, position, updated_at, local_updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => { for (let i = 0; i < 2500; i++) ins.run(bookId, chapterId, `A${i}`, html, i, NOW, NOW); })();

  const http = require('node:http');
  const read = (headers = {}) => new Promise((resolve, reject) => {
    http.get(`${srv.baseUrl}/book-editor/${bookId}/contents`, { headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, chunks }));
    }).on('error', reject);
  });
  await read();
  let last = performance.now(), max = 0, on = true;
  const tick = () => { const n = performance.now(); max = Math.max(max, n - last); last = n; if (on) setImmediate(tick); };
  setImmediate(tick);
  const r = await read();
  on = false;

  const t0 = performance.now();
  const body = Buffer.concat(r.chunks).toString('utf8');
  const json = JSON.parse(body);
  Buffer.from(JSON.stringify(json));
  const wholeMs = performance.now() - t0;
  assert.equal(json.pages.length, 2500);
  assert.equal(json.pages[2499].pageName, 'A2499');
  assert.equal(json.pages[2499].html, html);
  assert.equal(json.missing, 0);
  assert.ok(max < 60 || max < wholeMs / 3, `längste Pause ${Math.round(max)} ms, am Stück ${Math.round(wholeMs)} ms`);

  assert.ok(r.headers.etag);
  const again = await read({ 'if-none-match': r.headers.etag });
  assert.equal(again.status, 304);
  assert.equal(again.chunks.length, 0);
});
