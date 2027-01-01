'use strict';
// «Meine Statistik», Lektorat-Befund (routes/usersettings/profile-stats.js,
// docs/my-stats.md «Lektorat-Befund»): der Trend vergleicht nur Abschnitte,
// die zu beiden Zeitpunkten geprueft waren.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const ctx = bootstrap();
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const contentStore = require('../../lib/content-store');

const ME = 'lektorat-trend@test.dev';
let server, baseUrl;

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Trend' });
  const book = await contentStore.createBook({ name: 'Trendbuch', owner_email: ME }, null);
  bookAccess.grantAccess(book.id, ME, 'owner', ME);
  const a = await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'A', html: '<p>Alt.</p>' }, null);
  const b = await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'B', html: '<p>Neu.</p>' }, null);
  const ins = db.prepare('INSERT INTO page_checks (page_id, book_id, checked_at, error_count, user_email) VALUES (?, ?, ?, ?, ?)');
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
  // A: vor 40 Tagen 5 Befunde, heute 1 → besser. B erst heute geprueft, 10 Befunde.
  ins.run(a.id, book.id, daysAgo(40), 5, ME);
  ins.run(a.id, book.id, daysAgo(0), 1, ME);
  ins.run(b.id, book.id, daysAgo(0), 10, ME);

  await new Promise((resolve) => {
    const app = express();
    app.use((req, _res, next) => { req.session = { user: { email: ME } }; next(); });
    app.use('/me', require('../../routes/usersettings'));
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});

test.after(() => { if (server) server.close(); ctx.cleanup?.(); });

test('Trend nur ueber die zu beiden Zeitpunkten geprueften Abschnitte', async () => {
  const res = await fetch(`${baseUrl}/me/profile-stats`);
  assert.equal(res.status, 200);
  const { lektorat } = await res.json();
  assert.equal(lektorat.pagesChecked, 2);
  assert.equal(lektorat.totalFindings, 11);
  // Ueber alle Abschnitte stiege der Schnitt (5 → 5,5); gleich geprueft sinkt er (5 → 1).
  assert.equal(lektorat.trend, -1);
  assert.equal(lektorat.trendPages, 1);
});

// Server nie blockieren (lib/CLAUDE.md): viele Läufe mit langen Befundlisten
// dürfen andere Requests nicht bis zum Ende der Rechnung warten lassen.
test('Lektorat-Profil gibt den Event-Loop zwischendurch frei und rechnet wie am Stück', async (t) => {
  const { lektoratProfile } = require('../../db/profile-lektorat');
  const { computeLektoratProfile } = require('../../lib/lektorat-profile');
  const { localIsoDate, localIsoDaysAgo, dayStartIsoOf } = require('../../lib/local-date');
  const book = await contentStore.createBook({ name: 'Gross', owner_email: ME }, null);
  const ins = db.prepare('INSERT INTO page_checks (page_id, book_id, checked_at, error_count, errors_json, words) VALUES (?, ?, ?, ?, ?, 500)');
  const list = (seed) => JSON.stringify(Array.from({ length: 150 }, (_, i) => ({ typ: i % 2 ? 'stil' : 'grammatik', original: `w${(i * seed) % 97}`, erklaerung: 'x'.repeat(200) })));
  for (let p = 0; p < 60; p++) {
    const pg = await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'P' + p, html: '<p>x</p>' }, null);
    for (let c = 0; c < 4; c++) ins.run(pg.id, book.id, new Date(Date.now() - (c * 20 + 1) * 86400000).toISOString(), 150, list(c + 1));
  }
  // Uhr vorstellen statt auf Rechenzeit zu warten: nach jedem Abschnitt ist die
  // Zeitscheibe um, unabhaengig davon, wie schnell die Maschine ist.
  let clock = 0;
  t.mock.method(performance, 'now', () => (clock += 30));
  let turns = 0, running = true;
  const tick = () => { turns++; if (running) setImmediate(tick); };
  setImmediate(tick);
  const [a, b] = await Promise.all([lektoratProfile([book.id]), lektoratProfile([book.id])]);
  running = false;
  assert.ok(turns >= 10, `Event-Loop kam ${turns}-mal dran`);
  assert.equal(a, b, 'gleichzeitige Aufrufe teilen eine Rechnung');
  const rows = db.prepare('SELECT * FROM page_checks WHERE book_id = ?').all(book.id);
  assert.deepEqual(a, computeLektoratProfile(rows, { cutoffIso: dayStartIsoOf(localIsoDaysAgo(29)), dayOf: (iso) => localIsoDate(new Date(iso)) }));
});
