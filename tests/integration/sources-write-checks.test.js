'use strict';
// Integration test: Schreibwege der Quellen-Bibliothek — Feldpruefung der
// Kennungen (streng im Formular, tolerant beim Erfassen und Import), Identitaet
// auf normalisierten Werten, Fund-Index nach dem Zuordnen und die Pool-Kennzahlen
// von GET /sources/:id fuer Nicht-Besitzer.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
const ME = 'autor@test.dev';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/sources', require('../../routes/sources'));
    app.use('/capture', require('../../routes/capture'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});
test.beforeEach(() => {
  srv.user = ME;
  for (const t of ['source_citations', 'book_source_links', 'sources',
    'research_item_urls', 'research_items', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

// ── Formular: streng ─────────────────────────────────────────────────────────

test('POST /sources: ISBN mit falscher Pruefziffer → 400 INVALID_ISBN, gueltige geht durch', async () => {
  const BOOK = seedBook({ id: 9701 }).bookId;
  const bad = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', isbn: '1020304050' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error_code, 'INVALID_ISBN');
  assert.equal(bad.json.params.field, 'isbn');

  const ok = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', isbn: '3-518-28145-3' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.isbn, '3-518-28145-3');
});

test('POST/PUT /sources: DOI-Form, Werktitel als blosse URL, Link nur http(s)', async () => {
  const BOOK = seedBook({ id: 9702 }).bookId;
  let r = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', doi: 'keine-doi' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_DOI');

  r = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', container_title: 'https://example.org/#website' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'CONTAINER_TITLE_URL');
  assert.equal(r.json.params.field, 'container_title');

  r = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', url: 'ftp://example.org/a' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');

  r = await srv.api('POST', '/sources', {
    book_id: BOOK, title: 'X', doi: 'https://doi.org/10.1000/xyz123', container_title: 'Zeitschrift für http://-Kunde',
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  const put = await srv.api('PUT', `/sources/${r.json.id}`, { isbn: '2345678910' });
  assert.equal(put.status, 400);
  assert.equal(put.json.error_code, 'INVALID_ISBN');
});

test('POST /sources: Identitaet auf normalisierten Personen, Personen-Form geprueft', async () => {
  let r = await srv.api('POST', '/sources', { authors: [' '] });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'SOURCE_IDENTITY_REQ');

  r = await srv.api('POST', '/sources', { authors: [{ family: {} }] });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_VALUE');
  assert.equal(r.json.params.field, 'authors');

  r = await srv.api('POST', '/sources', { editors: [42] });
  assert.equal(r.status, 400);
  assert.equal(r.json.params.field, 'editors');

  r = await srv.api('POST', '/sources', { authors: [{ family: 'Kafka', given: 'Franz' }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('PUT /sources: archived nur true/false/0/1 — der String "0" archiviert nicht', async () => {
  const created = (await srv.api('POST', '/sources', { title: 'Archivtest' })).json;
  const bad = await srv.api('PUT', `/sources/${created.id}`, { archived: '0' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.params.field, 'archived');
  const ok = await srv.api('PUT', `/sources/${created.id}`, { archived: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.archived, 1);
});

// ── Erfassen + Import: tolerant ──────────────────────────────────────────────

test('POST /capture: unbrauchbare ISBN/DOI/Werktitel fallen weg, die Quelle entsteht', async () => {
  const BOOK = seedBook({ id: 9703 }).bookId;
  const r = await srv.api('POST', '/capture', {
    book_id: BOOK, mode: 'source', url: 'https://framework.example.org/wsjf', title: 'WSJF',
    isbn: '1020304050', doi: 'nope', container_title: 'https://framework.example.org/#website',
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.source_created, true);
  assert.equal(r.json.source.isbn, null);
  assert.equal(r.json.source.doi, null);
  assert.equal(r.json.source.container_title, null);
  assert.equal(r.json.source.title, 'WSJF');
});

test('POST /sources/import: unbrauchbare Kennungen fallen weg, der Eintrag wird importiert', async () => {
  const BOOK = seedBook({ id: 9704 }).bookId;
  const text = `@book{wsjf, title = {WSJF}, isbn = {2147483002}, doi = {foo}, url = {javascript:alert(1)}, year = {2020}}`;
  const { status, json } = await srv.api('POST', '/sources/import', { book_id: BOOK, format: 'bibtex', text });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.imported, 1);
  const [row] = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json;
  assert.equal(row.isbn, null);
  assert.equal(row.doi, null);
  assert.equal(row.url, null);
});

test('POST /sources/import: Zitierschluessel unbekannt → Titel+Jahr erkennt die vorhandene Quelle', async () => {
  const BOOK = seedBook({ id: 9705 }).bookId;
  const schema = require('../../db/schema');
  const existing = schema.createSource(ME, { csl_type: 'book', title: 'Die Verwandlung', year: '1915' });
  const text = `@book{kafka1915, title = {Die Verwandlung}, year = {1915}}`;
  const { json } = await srv.api('POST', '/sources/import', { book_id: BOOK, format: 'bibtex', text });
  assert.equal(json.imported, 0);
  assert.equal(json.skipped, 1);
  assert.equal(json.linked, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 1);
  assert.ok(schema.isSourceLinked(BOOK, existing.id));
});

// ── Zuordnen indiziert vorhandene Marker ─────────────────────────────────────

test('POST /sources/:id/link: Marker, die schon im Text stehen, landen im Fund-Index', async () => {
  const schema = require('../../db/schema');
  const src = schema.createSource(ME, { title: 'Spaet zugeordnet' });
  const html = `<p>Text <span class="cite" data-src="${src.id}" data-loc="4">(X)</span> weiter.</p>`;
  const { bookId, pageId } = seedBook({ id: 9706, page: html });
  // Der Seiten-Write lief, bevor die Quelle dem Buch gehoerte — der Buch-Guard
  // hat nichts indiziert.
  assert.equal(schema.listPageCitations(pageId).length, 0);

  const r = await srv.api('POST', `/sources/${src.id}/link`, { book_id: bookId });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.added, true);
  assert.deepEqual(schema.listPageCitations(pageId).map(c => c.source_id), [src.id]);
  assert.equal(r.json.source.cite_count, 1);
});

test('POST /sources/import: Zuordnung einer vorhandenen Quelle indiziert ihre Marker', async () => {
  const schema = require('../../db/schema');
  const src = schema.createSource(ME, { title: 'Aus der Bib', citekey: 'bib1' });
  const { bookId, pageId } = seedBook({ id: 9707, page: `<p><span class="cite" data-src="${src.id}">(B)</span></p>` });
  const text = `@book{bib1, title = {Aus der Bib}}`;
  const { json } = await srv.api('POST', '/sources/import', { book_id: bookId, format: 'bibtex', text });
  assert.equal(json.linked, 1);
  assert.deepEqual(schema.listPageCitations(pageId).map(c => c.source_id), [src.id]);
});

// ── GET /sources/:id ohne book_id ────────────────────────────────────────────

test('GET /sources/:id: Pool-Kennzahlen nur fuer den Besitzer', async () => {
  const PRIVAT = seedBook({ id: 9708, name: 'Privat' }).bookId;
  const GETEILT = seedBook({ id: 9709, name: 'Geteilt' }).bookId;
  require('../../db/book-access').grantAccess(GETEILT, 'mitarbeit@test.dev', 'viewer', ME);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position, updated_at) VALUES (?,?,?,?,?)')
    .run(97081, PRIVAT, 'Geheim', 1, '2026-01-01T00:00:00.000Z');
  const schema = require('../../db/schema');
  const src = schema.createSource(ME, { title: 'Zweimal' });
  schema.linkSource(PRIVAT, src.id, ME);
  schema.linkSource(GETEILT, src.id, ME);
  schema.replacePageCitations(97081, [{ sourceId: src.id, count: 5, firstOffset: 0 }]);

  const own = (await srv.api('GET', `/sources/${src.id}`)).json;
  assert.equal(own.book_count, 2);
  assert.equal(own.cite_count, 5);

  srv.user = 'mitarbeit@test.dev';
  const r = await srv.api('GET', `/sources/${src.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.book_count, undefined);
  assert.equal(r.json.cite_count, undefined);
  assert.equal(r.json.cite_pages, undefined);
  assert.equal(r.json.quote_chars, undefined);
  assert.equal(r.json.title, 'Zweimal');
});

// ── Personen ─────────────────────────────────────────────────────────────────

test('POST /capture: zerlegter Koerperschaftsname der Erweiterung wird literal', async () => {
  const BOOK = seedBook({ id: 9710 }).bookId;
  const r = await srv.api('POST', '/capture', {
    book_id: BOOK, mode: 'source', url: 'https://en.wikipedia.org/wiki/Cynefin_framework', title: 'Cynefin',
    authors: [{ family: 'projects', given: 'Contributors to Wikimedia' }, { family: 'Snowden', given: 'Dave' }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.source.authors, [
    { literal: 'Contributors to Wikimedia projects' },
    { family: 'Snowden', given: 'Dave' },
  ]);
});

test('POST /sources/import: «and others» bleibt als authors_et_al erhalten', async () => {
  const BOOK = seedBook({ id: 9711 }).bookId;
  const text = `@book{viele, title = {Viele}, author = {Kafka, Franz and others}, year = {2020}}`;
  const { json } = await srv.api('POST', '/sources/import', { book_id: BOOK, format: 'bibtex', text });
  assert.equal(json.imported, 1, JSON.stringify(json));
  const [row] = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json;
  assert.deepEqual(row.authors, [{ family: 'Kafka', given: 'Franz' }]);
  assert.equal(row.authors_et_al, true);
});

// ── Lange Adressen ───────────────────────────────────────────────────────────

test('POST /capture: URL ueber 500 Zeichen bleibt ganz, zweites Erfassen findet die Quelle', async () => {
  const BOOK = seedBook({ id: 9721 }).bookId;
  const url = `https://books.example.org/books?id=abc&q=${'x'.repeat(700)}`;
  const first = await srv.api('POST', '/capture', { book_id: BOOK, mode: 'source', url, title: 'Lang' });
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(first.json.source_created, true);
  assert.equal(first.json.source.url, url);
  const again = await srv.api('POST', '/capture', { book_id: BOOK, mode: 'source', url, title: 'Lang' });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.source_created, false);
  assert.equal(again.json.source.id, first.json.source.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 1);
});

test('POST /sources: URL ueber dem Deckel → 400 INVALID_URL statt still gekuerzt', async () => {
  const BOOK = seedBook({ id: 9722 }).bookId;
  const r = await srv.api('POST', '/sources', { book_id: BOOK, title: 'X', url: `https://e.org/${'y'.repeat(2100)}` });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');
});

// ── Buch-ACL auf buchbezogenen Antworten ─────────────────────────────────────

test('PUT /sources/:id?book_id=: fremdes Buch → 403, keine buchbezogenen Kennzahlen', async () => {
  const FREMD = seedBook({ id: 9723, user: 'mitarbeit@test.dev', owner: 'mitarbeit@test.dev' }).bookId;
  const schema = require('../../db/schema');
  const src = schema.createSource(ME, { title: 'Meine' });
  schema.linkSource(FREMD, src.id, ME);
  const r = await srv.api('PUT', `/sources/${src.id}?book_id=${FREMD}`, {});
  assert.equal(r.status, 403);
  assert.equal(r.json.cite_count, undefined);
});

test('Besitzer ohne Buchzugriff: /books verbirgt den Namen, /citations die Fundstellen', async () => {
  const MEINS = seedBook({ id: 9724, name: 'Meins' }).bookId;
  const FREMD = seedBook({ id: 9725, name: 'Bobs Geheimprojekt', user: 'mitarbeit@test.dev', owner: 'mitarbeit@test.dev' }).bookId;
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position, updated_at) VALUES (?,?,?,?,?)')
    .run(97251, FREMD, 'Geheimer Abschnitt', 1, '2026-01-01T00:00:00.000Z');
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position, updated_at) VALUES (?,?,?,?,?)')
    .run(97241, MEINS, 'Eigener Abschnitt', 1, '2026-01-01T00:00:00.000Z');
  const schema = require('../../db/schema');
  const src = schema.createSource(ME, { title: 'Geteilt' });
  schema.linkSource(MEINS, src.id, ME);
  schema.linkSource(FREMD, src.id, ME);
  schema.replacePageCitations(97251, [{ sourceId: src.id, count: 3, firstOffset: 0 }]);
  schema.replacePageCitations(97241, [{ sourceId: src.id, count: 1, firstOffset: 0 }]);

  const books = await srv.api('GET', `/sources/${src.id}/books`);
  assert.equal(books.status, 200);
  // Die Zahl bleibt ehrlich (Loesch-Warnung), der fremde Name nicht.
  assert.equal(books.json.length, 2);
  assert.ok(!JSON.stringify(books.json).includes('Geheimprojekt'));
  assert.deepEqual(books.json.find(b => b.name === 'Meins')?.book_id, MEINS);

  const cites = await srv.api('GET', `/sources/${src.id}/citations`);
  assert.equal(cites.status, 200);
  assert.deepEqual(cites.json.map(c => c.page_name), ['Eigener Abschnitt']);
});
