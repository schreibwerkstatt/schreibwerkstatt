'use strict';
// POST /content/pages/:id/offline-revisions (docs/revisionen.md →
// «Offline-Zwischenstände»): Zwischenstände einer Offline-Schreibsitzung kommen
// rückdatiert als Revisionen (Quelle 'offline') an — nur editor, Zeitfenster
// gedeckelt, aktive Inhalte gestrippt, Nachsenden legt nichts doppelt an, der
// Abschnitt selbst bleibt unberührt.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { bootstrap } = require('./_helpers/setup');

const OWNER = 'autorin@test.dev';
const VIEWER = 'leser@test.dev';
const BOOK = 9601;
const PAGE = 96011;
const NOW = new Date().toISOString();
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

let ctx, db, server, baseUrl;
let asUser = OWNER;

async function api(method, path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch (_) {}
  return { status: res.status, json };
}

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: asUser } }; next(); });
  app.use('/content', require('../../routes/content'));
  await new Promise((resolve) => {
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
  for (const e of [OWNER, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(e, NOW);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(BOOK, 'Roman', NOW, NOW);
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html)
              VALUES (?, ?, 'Abschnitt', 0, ?, '<p>Stand vor dem Ausfall</p>')`).run(PAGE, BOOK, ago(300));
  const access = require('../../db/book-access');
  access.grantAccess(BOOK, OWNER, 'owner', OWNER);
  access.grantAccess(BOOK, VIEWER, 'viewer', OWNER);
});
test.after(() => {
  if (server) server.close();
  ctx.cleanup();
});

const revRows = (pageId = PAGE) => db.prepare(
  'SELECT body_html, source, summary, created_at, user_email FROM page_revisions WHERE page_id = ? ORDER BY created_at, id',
).all(pageId);

// Die Zwischenstände dieses Falls sind JÜNGER als der letzte Save des Abschnitts
// (der Offline-Text kam nie an). Sie bleiben als Geschichte; danach zieht der
// Server den gespeicherten Stand als jüngste Revision nach (Summary
// `after offline`) — sonst wäre die jüngste Revision ein Text, der nicht im
// Abschnitt steht, und der Dedup des nächsten Saves vergliche gegen ihn.
test('Zwischenstände kommen rückdatiert als Quelle offline an, Abschnitt bleibt', async () => {
  const items = [
    { html: '<p>Stand vor dem Ausfall. Erster Absatz offline.</p>', at: ago(200) },
    { html: '<p>Stand vor dem Ausfall. Zweiter Absatz offline.</p><p onclick="x()">klick</p>', at: ago(185) },
    { html: '<p>zu alt</p>', at: new Date(Date.now() - 8 * 86400e3).toISOString() },
    { html: '<p>Zukunft</p>', at: new Date(Date.now() + 3600e3).toISOString() },
    { html: '', at: ago(170) },
  ];
  const r = await api('POST', `/content/pages/${PAGE}/offline-revisions`, { revisions: items });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { inserted: 2, skipped: 3 });
  const rows = revRows();
  assert.deepEqual(rows.map((x) => x.source), ['offline', 'offline', 'main']);
  assert.deepEqual(rows.slice(0, 2).map((x) => x.created_at), [items[0].at, items[1].at]);
  assert.equal(rows[0].user_email, OWNER);
  assert.doesNotMatch(rows[1].body_html, /onclick/, 'aktive Inhalte gestrippt');
  const page = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').get(PAGE);
  assert.equal(page.body_html, '<p>Stand vor dem Ausfall</p>', 'Abschnitt unverändert');
  assert.equal(rows[2].summary, 'after offline', 'gespeicherter Stand als jüngste Revision nachgezogen');
  assert.equal(rows[2].body_html, page.body_html);
  assert.equal(rows[2].user_email, null);
  assert.ok(rows[2].created_at > items[1].at);

  // Nachsenden nach verlorener Antwort: nichts doppelt, auch kein zweiter Nachzug.
  const again = await api('POST', `/content/pages/${PAGE}/offline-revisions`, { revisions: items.slice(0, 2) });
  assert.deepEqual(again.json, { inserted: 0, skipped: 2 });
  assert.equal(revRows().length, 3);
});

test('Zwischenstände vor dem letzten Save: kein Nachzug; Uhr des Clients voraus → auf jetzt gekappt', async () => {
  const P2 = PAGE + 1;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html)
              VALUES (?, ?, 'Zwei', 1, ?, '<p>alt</p>')`).run(P2, BOOK, ago(300));
  // Save nach dem Wiederverbinden (Outbox) ist schon durch.
  const cur = db.prepare('SELECT updated_at FROM pages WHERE page_id = ?').get(P2).updated_at;
  const saved = await api('PUT', `/content/pages/${P2}`, { html: '<p>alt. offline geschrieben. fertig.</p>', expected_updated_at: cur });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  const before = revRows(P2).length;
  const r = await api('POST', `/content/pages/${P2}/offline-revisions`, { revisions: [{ html: '<p>alt. offline geschrieben.</p>', at: ago(100) }] });
  assert.deepEqual(r.json, { inserted: 1, skipped: 0 });
  const rows = revRows(P2);
  assert.equal(rows.length, before + 1, 'kein Nachzug: jüngste Revision ist schon der gespeicherte Stand');
  assert.equal(rows.at(-1).summary, null);

  // Client-Uhr 3 s voraus (innerhalb der Toleranz): Zeitpunkt nie nach «jetzt».
  const P3 = PAGE + 2;
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, position, updated_at, body_html)
              VALUES (?, ?, 'Drei', 2, ?, '<p>drei</p>')`).run(P3, BOOK, ago(300));
  const ahead = new Date(Date.now() + 3000).toISOString();
  const t0 = new Date().toISOString();
  await api('POST', `/content/pages/${P3}/offline-revisions`, { revisions: [{ html: '<p>drei vier</p>', at: ahead }] });
  const off = revRows(P3).find((x) => x.source === 'offline');
  assert.ok(off.created_at < ahead && off.created_at >= t0.slice(0, 19), `gekappt: ${off.created_at}`);
  assert.equal(revRows(P3).at(-1).summary, 'after offline');
});

test('nur mit Schreibrecht; unbekannter Abschnitt 404; kaputter Body 400', async () => {
  asUser = VIEWER;
  try {
    const r = await api('POST', `/content/pages/${PAGE}/offline-revisions`, { revisions: [{ html: '<p>x</p>', at: ago(10) }] });
    assert.equal(r.status, 403);
  } finally { asUser = OWNER; }
  const missing = await api('POST', '/content/pages/99999999/offline-revisions', { revisions: [] });
  assert.equal(missing.status, 404);
  const bad = await api('POST', `/content/pages/${PAGE}/offline-revisions`, { revisions: 'nein' });
  assert.equal(bad.status, 400);
});
