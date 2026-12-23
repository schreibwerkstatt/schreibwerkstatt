'use strict';
// Integration: Ablage (routes/stash.js, db/book-stash.js, docs/ablage.md).
//   - ACL: viewer liest, editor schreibt, Fremde 403
//   - Speichern läuft durch cleanPageHtml, data-bid fällt weg
//   - Herkunft: fremde page_id wird NULL; gelöschter Abschnitt → SET NULL
//   - Leer → 400, zu gross → 413 mit params.max, Löschen 404 bei fremder ID
//   - Buch löschen nimmt die Ablage mit (CASCADE)

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx, db, cs, srv, stashDb;

const OWNER = 'autor@test.dev';
const VIEWER = 'leser@test.dev';
const STRANGER = 'fremd@test.dev';
const COAUTHOR = 'mitautorin@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const reqCtx = () => ({ session: { user: { email: OWNER } } });

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  cs = require('../../lib/content-store');
  stashDb = require('../../db/book-stash');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/stash', require('../../routes/stash'));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

let BOOK = 900;
async function seedFixture() {
  const { grantAccess } = require('../../db/book-access');
  for (const e of [OWNER, VIEWER, STRANGER, COAUTHOR]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(e);
  const { bookId } = seedBook({ id: ++BOOK, name: 'Roman', user: OWNER, role: 'owner', now: NOW });
  grantAccess(bookId, VIEWER, 'viewer', OWNER);
  grantAccess(bookId, COAUTHOR, 'editor', OWNER);
  const page = await cs.createPage({ book_id: bookId, name: 'Anfang', html: '<p>Es war einmal.</p>' }, reqCtx());
  return { bookId, page };
}

const pageIdOf = (page) => page.page_id ?? page.id;

test('Ablage: ablegen, lesen, löschen — ACL je Rolle', async () => {
  const { bookId, page } = await seedFixture();
  const body = { html: '<p data-bid="b1">Gestrichen <script>x()</script>war <strong>gut</strong>.</p>', page_id: pageIdOf(page) };

  assert.equal((await srv.api('POST', `/stash/${bookId}`, body, { as: VIEWER })).status, 403);
  assert.equal((await srv.api('GET', `/stash/${bookId}`, null, { as: STRANGER })).status, 403);

  const created = await srv.api('POST', `/stash/${bookId}`, body, { as: COAUTHOR });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.doesNotMatch(created.json.html, /data-bid|<script/);
  assert.match(created.json.html, /<strong>gut<\/strong>/);
  assert.equal(created.json.page_id, pageIdOf(page));
  assert.equal(created.json.user_email, COAUTHOR);

  const list = await srv.api('GET', `/stash/${bookId}`, null, { as: VIEWER });
  assert.equal(list.status, 200);
  assert.equal(list.json.entries.length, 1);
  assert.equal(list.json.entries[0].page_name, 'Anfang');

  assert.equal((await srv.api('DELETE', `/stash/${bookId}/${created.json.id}`, null, { as: VIEWER })).status, 403);
  assert.equal((await srv.api('DELETE', `/stash/${bookId}/${created.json.id}`)).status, 200);
  const gone = await srv.api('DELETE', `/stash/${bookId}/${created.json.id}`);
  assert.equal(gone.status, 404);
  assert.equal(gone.json.error_code, 'STASH_NOT_FOUND');
});

test('Ablage: leer, zu gross, fremde Herkunft, fremde ID', async () => {
  const { bookId } = await seedFixture();
  const other = await seedFixture();

  const empty = await srv.api('POST', `/stash/${bookId}`, { html: '<p> &nbsp;</p>' });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.error_code, 'STASH_EMPTY');

  const big = await srv.api('POST', `/stash/${bookId}`, { html: `<p>${'a'.repeat(stashDb.STASH_MAX_HTML)}</p>` });
  assert.equal(big.status, 413);
  assert.equal(big.json.error_code, 'STASH_TOO_LARGE');
  assert.equal(big.json.params.max, stashDb.STASH_MAX_HTML);

  // Abschnitt eines anderen Buchs: Passage landet, Herkunft fällt weg.
  const foreign = await srv.api('POST', `/stash/${bookId}`, { html: '<p>Satz</p>', page_id: pageIdOf(other.page) });
  assert.equal(foreign.status, 201);
  assert.equal(foreign.json.page_id, null);

  // Eintrag des anderen Buchs lässt sich über dieses nicht löschen.
  assert.equal((await srv.api('DELETE', `/stash/${other.bookId}/${foreign.json.id}`)).status, 404);
});

test('Ablage: Abschnitt gelöscht → Herkunft NULL; Buch gelöscht → Ablage weg', async () => {
  const { bookId, page } = await seedFixture();
  const row = (await srv.api('POST', `/stash/${bookId}`, { html: '<p>Bleibt</p>', page_id: pageIdOf(page) })).json;

  db.prepare('DELETE FROM pages WHERE page_id = ?').run(pageIdOf(page));
  const after = stashDb.listStash(bookId);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, row.id);
  assert.equal(after[0].page_id, null);

  db.prepare('DELETE FROM books WHERE book_id = ?').run(bookId);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM book_stash WHERE book_id = ?').get(bookId).n, 0);
});
