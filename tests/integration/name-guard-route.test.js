'use strict';
// Integration: Namens-Check (routes/name-guard.js) liest den echten Abschnittstext
// aus dem Content-Store. Die Erkennung selbst prüft tests/unit/name-guard.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'nameguard-me@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const BOOK = 9761;
let srv;

test.before(async () => {
  bootstrap();
  const { db } = require('../../db/schema');
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(ME);
  seedBook({ id: BOOK, name: 'Namen', user: ME, owner: ME, now: NOW });
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(97611, BOOK, 'S1', '<p>Stefan kam. Stefan ging. Stefan blieb.</p><p>Stefann schlief.</p>', NOW);
  db.prepare('INSERT INTO figures (book_id, fig_id, name, updated_at, user_email) VALUES (?, ?, ?, ?, ?)')
    .run(BOOK, 'fig_1', 'Stefan', NOW, ME);
  srv = await startApp({ user: ME, mount: (app) => { app.use('/name-guard', require('../../routes/name-guard')); } });
});

test.after(() => srv.close());

test('Namens-Check findet eine Schreibvariante im Abschnittstext', async () => {
  const r = await srv.api('POST', `/name-guard/${BOOK}/check`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.clusters.length, 1);
  assert.equal(r.json.clusters[0].canonical, 'Stefan');
  assert.equal(r.json.clusters[0].canonicalCount, 3);
  assert.deepEqual(r.json.clusters[0].variants.map(v => v.form), ['Stefann']);
});
