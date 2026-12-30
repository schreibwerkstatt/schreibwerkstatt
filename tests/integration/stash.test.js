'use strict';
// Integration: Ablage (routes/stash.js, db/book-stash.js, docs/ablage.md).
//   - ACL: viewer liest, editor schreibt, Fremde 403
//   - Speichern läuft durch cleanPageHtml, data-bid fällt weg
//   - Herkunft: fremde page_id wird NULL; gelöschter Abschnitt → SET NULL
//   - Leer → 400, zu gross → 413 mit params.max, Löschen 404 bei fremder ID
//   - Buch löschen nimmt die Ablage mit (CASCADE)
//   - Liste ohne HTML (Anriss, Zeichen, needs_notebook), HTML einzeln; Suche `q`
//   - PATCH: Notiz (editor), Vermerk «eingefügt»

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
  assert.equal(list.json.entries[0].html, undefined, 'Liste trägt kein HTML');
  assert.equal(list.json.entries[0].preview, 'Gestrichen war gut.');
  assert.equal(list.json.entries[0].chars, 'Gestrichen war gut.'.length);
  assert.equal(list.json.entries[0].needs_notebook, false);

  const one = await srv.api('GET', `/stash/${bookId}/${created.json.id}`, null, { as: VIEWER });
  assert.equal(one.status, 200);
  assert.equal(one.json.html, created.json.html);
  assert.equal((await srv.api('GET', `/stash/${bookId}/${created.json.id}`, null, { as: STRANGER })).status, 403);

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

test('Ablage: Notiz und Vermerk «eingefügt» per PATCH, Suche über Text, Notiz und Herkunft', async () => {
  const { bookId, page } = await seedFixture();
  const a = (await srv.api('POST', `/stash/${bookId}`, { html: '<p>Der Hund bellt.</p>', page_id: pageIdOf(page) })).json;
  const b = (await srv.api('POST', `/stash/${bookId}`, { html: '<table><tr><td>Zelle</td></tr></table>' })).json;

  assert.equal((await srv.api('PATCH', `/stash/${bookId}/${a.id}`, { note: 'x' }, { as: VIEWER })).status, 403);
  const noted = await srv.api('PATCH', `/stash/${bookId}/${a.id}`, { note: '  für Kapitel Sieben ' }, { as: COAUTHOR });
  assert.equal(noted.status, 200, JSON.stringify(noted.json));
  assert.equal(noted.json.note, 'für Kapitel Sieben');
  assert.equal(noted.json.inserted_at, null);
  assert.equal(noted.json.html, undefined);

  const tooLong = await srv.api('PATCH', `/stash/${bookId}/${a.id}`, { note: 'x'.repeat(5000) });
  assert.equal(tooLong.status, 400);
  assert.equal(tooLong.json.error_code, 'STASH_NOTE_TOO_LONG');

  const ins = await srv.api('PATCH', `/stash/${bookId}/${b.id}`, { inserted: true });
  assert.equal(ins.status, 200);
  assert.match(ins.json.inserted_at, /^\d{4}-\d\d-\d\dT/);
  assert.equal(ins.json.needs_notebook, true);
  assert.equal(ins.json.note, null, 'Vermerk lässt die Notiz in Ruhe');

  const cleared = await srv.api('PATCH', `/stash/${bookId}/${a.id}`, { note: '' });
  assert.equal(cleared.json.note, null);
  await srv.api('PATCH', `/stash/${bookId}/${a.id}`, { note: 'für Kapitel Sieben' });

  const ids = async (q) => (await srv.api('GET', `/stash/${bookId}?q=${encodeURIComponent(q)}`)).json.entries.map((e) => e.id);
  assert.deepEqual(await ids('HUND'), [a.id]);
  assert.deepEqual(await ids('sieben'), [a.id], 'Notiz');
  assert.deepEqual(await ids('anfang'), [a.id], 'Herkunftsabschnitt');
  assert.deepEqual(await ids('zelle'), [b.id]);
  assert.deepEqual(await ids('nirgends'), []);

  const other = await seedFixture();
  assert.equal((await srv.api('PATCH', `/stash/${other.bookId}/${a.id}`, { note: 'x' })).status, 404);
});

// ── Bilder: die Passage besitzt ihre eigene Kopie ────────────────────────────
const pageImages = require('../../db/page-images');
const PNG = Buffer.from([1, 2, 3, 4]);
const seedImage = (page) => Number(pageImages.insertPageImage({ pageId: pageIdOf(page), mime: 'image/png', width: 8, height: 6, image: PNG }));
const imgIdIn = (html) => Number(/\/content\/page-image\/(\d+)/.exec(html)?.[1]);
const figure = (id) => `<figure><img src="/content/page-image/${id}" alt="A"><figcaption>Legende</figcaption></figure>`;

test('Ablage: Bild überlebt das Löschen des Herkunfts-Abschnitts und verschwindet mit der Passage', async () => {
  const { bookId, page } = await seedFixture();
  const src = seedImage(page);
  const row = (await srv.api('POST', `/stash/${bookId}`, { html: figure(src), page_id: pageIdOf(page) })).json;
  const own = imgIdIn(row.html);
  assert.ok(own && own !== src, 'Passage zeigt auf ihre eigene Kopie');

  await cs.deletePage(pageIdOf(page), reqCtx());
  assert.equal(pageImages.getPageImage(src), undefined);
  const img = pageImages.getPageImage(own);
  assert.deepEqual([img.book_id, img.page_id, img.width, [...img.image]], [bookId, null, 8, [...PNG]]);
  assert.ok((await srv.api('GET', `/stash/${bookId}/${row.id}`)).json.html.includes(`/content/page-image/${own}`));

  assert.equal((await srv.api('DELETE', `/stash/${bookId}/${row.id}`)).status, 200);
  assert.equal(pageImages.getPageImage(own), undefined, 'keine Leiche in page_images');
});

test('Ablage: jedes Bild der Passage bekommt eine eigene Kopie, auch jenseits von 50', async () => {
  const { bookId, page } = await seedFixture();
  const src = Array.from({ length: 60 }, () => seedImage(page));
  const row = (await srv.api('POST', `/stash/${bookId}`, { html: src.map(figure).join(''), page_id: pageIdOf(page) })).json;
  const own = [...row.html.matchAll(/page-image\/(\d+)/g)].map((m) => Number(m[1]));
  assert.equal(new Set(own).size, 60);
  assert.deepEqual(own.filter((id) => src.includes(id)), []);
});

test('Ablage: Löschen mit to_page übergibt die Bilder dem Abschnitt, fremder Abschnitt abgelehnt', async () => {
  const { bookId, page } = await seedFixture();
  const other = await seedFixture();
  const src = seedImage(page);
  const row = (await srv.api('POST', `/stash/${bookId}`, { html: figure(src) })).json;
  const own = imgIdIn(row.html);

  const bad = await srv.api('DELETE', `/stash/${bookId}/${row.id}?to_page=${pageIdOf(other.page)}`);
  assert.deepEqual([bad.status, bad.json.error_code], [400, 'INVALID_PAGE_ID']);
  assert.equal((await srv.api('GET', `/stash/${bookId}/${row.id}`)).status, 200, 'Passage bleibt');

  assert.equal((await srv.api('DELETE', `/stash/${bookId}/${row.id}?to_page=${pageIdOf(page)}`)).status, 200);
  assert.equal(pageImages.getPageImage(own).page_id, pageIdOf(page), 'gleiche Bild-ID, jetzt am Abschnitt');
});

test('Ablage: ein Bild aus einem nicht lesbaren Buch wird nicht kopiert', async () => {
  const { bookId } = await seedFixture();
  const { bookId: foreignBook } = seedBook({ id: ++BOOK, name: 'Fremd', user: STRANGER, role: 'owner', now: NOW });
  const page = await cs.createPage({ book_id: foreignBook, name: 'X', html: '<p>x</p>' }, { session: { user: { email: STRANGER } } });
  const src = seedImage(page);
  const row = (await srv.api('POST', `/stash/${bookId}`, { html: figure(src) })).json;
  assert.equal(imgIdIn(row.html), src);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM page_images WHERE stash_id = ?').get(row.id).n, 0);
});

// ── In die Ablage eines anderen Buchs ────────────────────────────────────────
test('Ablage: Passage in ein anderes Buch — Bilder, Notiz, eigene Quellen kommen mit, Querverweise werden Text', async () => {
  const { bookId, page } = await seedFixture();
  const target = await seedFixture();
  const addSource = (owner, title) => Number(db.prepare(
    "INSERT INTO sources (owner_email, title) VALUES (?, ?)").run(owner, title).lastInsertRowid);
  const mine = addSource(OWNER, 'Meine');
  const theirs = addSource(COAUTHOR, 'Fremde');
  const html = `<p>Satz <span class="cite" data-src="${mine}" data-loc="4">(A, 2020)</span> und <span class="cite" data-src="${theirs}">(B, 2021)</span>, `
    + `siehe <span class="xref" data-xref="chapter" data-xref-id="7">Kapitel 3</span>.</p>`
    + `<blockquote data-src="${theirs}"><p>Zitat</p></blockquote>` + figure(seedImage(page));
  const row = (await srv.api('POST', `/stash/${bookId}`, { html, page_id: pageIdOf(page) })).json;
  await srv.api('PATCH', `/stash/${bookId}/${row.id}`, { note: 'für später' });

  const copy = (body, opts) => srv.api('POST', `/stash/${bookId}/${row.id}/copy`, body, opts);
  assert.equal((await copy({ target_book_id: target.bookId }, { as: VIEWER })).status, 403, 'Ziel braucht Schreibrecht');
  assert.equal((await copy({ target_book_id: target.bookId }, { as: STRANGER })).status, 403);
  assert.equal((await copy({ target_book_id: bookId })).status, 400, 'nicht ins selbe Buch');
  assert.equal((await srv.api('POST', `/stash/${bookId}/999999/copy`, { target_book_id: target.bookId })).status, 404);

  const res = await copy({ target_book_id: target.bookId });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const out = res.json;
  assert.deepEqual([out.book_id, out.page_id, out.note, out.user_email], [target.bookId, null, 'für später', OWNER]);
  assert.match(out.html, new RegExp(`class="cite" data-src="${mine}" data-loc="4"`));
  assert.doesNotMatch(out.html, /xref/);
  assert.match(out.html, /siehe Kapitel 3\./);
  assert.doesNotMatch(out.html, new RegExp(`data-src="${theirs}"`));
  assert.match(out.html, /\(B, 2021\)/);
  assert.equal(pageImages.getPageImage(imgIdIn(out.html)).book_id, target.bookId);
  const { isSourceLinked } = require('../../db/sources');
  assert.equal(isSourceLinked(target.bookId, mine), true);
  assert.equal(isSourceLinked(target.bookId, theirs), false);
  assert.equal(stashDb.listStash(bookId).length, 1, 'das Original bleibt');
});

test('Ablegen mit vielen Bildern: der Server bleibt dazwischen ansprechbar', async () => {
  const { insertPageImage } = require('../../db/page-images');
  const { db } = require('../../db/connection');
  const stashDb = require('../../db/book-stash');
  const page = db.prepare('SELECT page_id, book_id FROM pages LIMIT 1').get();
  const src = Array.from({ length: 6 }, (_, i) => insertPageImage({ pageId: page.page_id, mime: 'image/png', image: Buffer.from([i]) }));
  let ticks = 0;
  let laeuft = true;
  const tick = () => { if (laeuft) { ticks++; setImmediate(tick); } };
  setImmediate(tick);
  const row = await stashDb.createStashEntry(page.book_id, { html: src.map(i => `<img src="/content/page-image/${i}">`).join(''), canReadBook: () => true });
  laeuft = false;
  assert.ok(ticks >= src.length, `nur ${ticks} Pausen`);
  const ids = [...row.html.matchAll(/page-image\/(\d+)/g)].map(m => Number(m[1]));
  assert.equal(new Set(ids).size, 6);
  assert.ok(ids.every(i => !src.map(Number).includes(i)), 'eigene Kopien');
});

test('Einfügen und löschen mit vielen Bildern: Übergabe gibt dazwischen ab, alle Bilder am Abschnitt', async () => {
  const { insertPageImage } = require('../../db/page-images');
  const { db } = require('../../db/connection');
  const stashDb = require('../../db/book-stash');
  const page = db.prepare('SELECT page_id, book_id FROM pages LIMIT 1').get();
  const src = Array.from({ length: 6 }, (_, i) => insertPageImage({ pageId: page.page_id, mime: 'image/png', image: Buffer.from([i]) }));
  const row = await stashDb.createStashEntry(page.book_id, { html: src.map(i => `<img src="/content/page-image/${i}">`).join(''), canReadBook: () => true });
  const own = [...row.html.matchAll(/page-image\/(\d+)/g)].map(m => Number(m[1]));
  let ticks = 0;
  let laeuft = true;
  const tick = () => { if (laeuft) { ticks++; setImmediate(tick); } };
  setImmediate(tick);
  assert.equal(await stashDb.deleteStashEntry(page.book_id, row.id, { toPageId: page.page_id }), true);
  laeuft = false;
  assert.ok(ticks >= own.length, `nur ${ticks} Pausen`);
  for (const id of own) assert.equal(db.prepare('SELECT page_id FROM page_images WHERE id = ?').get(id)?.page_id, page.page_id);
});
