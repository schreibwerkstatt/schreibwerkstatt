'use strict';
// Integration test: die drei Import-/Uebernahme-Endpunkte von routes/sources.js.
// Der Parser selbst ist pure und in tests/unit/bib-parse.test.mjs abgedeckt —
// hier geht es um das, was nur an der HTTP-Schicht sichtbar wird:
//   - POST /sources/import: ein kaputter Eintrag bricht den Import NICHT ab,
//     Duplikate werden erkannt statt verdoppelt, ein zweiter Import in ein
//     zweites Buch ordnet die vorhandene Pool-Quelle zu (`linked`)
//   - GET  /sources/lookup: Validierung, Treffer, 404 vs. 502 (fetch gestubbt —
//     kein Test haengt an Crossref/OpenLibrary)
//   - POST /sources/from-research: Vorbelegung + ACL ueber das Buch des Items
//
// Faehrt den echten Router unter Express hoch (Fake-Session liefert den User),
// ACL via grantAccess — dasselbe Muster wie research-routes.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const NOW = '2026-01-01T00:00:00.000Z';
const FIXTURES = path.join(__dirname, '..', 'fixtures', 'bib');
const BIBTEX = readFileSync(path.join(FIXTURES, 'zotero-export.bib'), 'utf8');
const RIS = readFileSync(path.join(FIXTURES, 'endnote-export.ris'), 'utf8');

// fetch nur fuer den Lookup-Pfad ersetzen — der Testserver selbst laeuft ueber
// dasselbe globale fetch, darum wird der Stub um den Aufruf herum gesetzt.
async function withFetch(stub, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = (url, opts) => {
    const u = String(url);
    if (u.startsWith(srv.baseUrl)) return original(url, opts);
    return stub(u, opts);
  };
  try { return await fn(); } finally { globalThis.fetch = original; }
}

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
});

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: 'autor@test.dev', mount: (app) => {
    app.use('/sources', require('../../routes/sources'));
    app.use('/research', require('../../routes/research'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = 'autor@test.dev';
  for (const t of ['source_citations', 'book_source_links', 'sources',
    'research_item_urls', 'research_items', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

const importBib = (bookId, format = 'bibtex', text = BIBTEX) =>
  srv.api('POST', '/sources/import', { book_id: bookId, format, text });

// ── POST /sources/import ─────────────────────────────────────────────────────

test('import bibtex: legt alle brauchbaren Eintraege an und meldet den unbrauchbaren', async () => {
  const BOOK = seedBook({ id: 9401 }).bookId;
  const { status, json } = await importBib(BOOK);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.total, 7);
  assert.equal(json.imported, 6);
  assert.equal(json.skipped, 0);
  // Der @misc-Eintrag der Fixture hat weder Titel noch Person.
  assert.deepEqual(json.errors, [{ index: 5, label: 'ohnetitel', error_code: 'SOURCE_IDENTITY_REQ' }]);

  const rows = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json;
  assert.equal(rows.length, 6);
  const kafka = rows.find(r => r.citekey === 'kafka1915');
  assert.equal(kafka.title, 'Die Verwandlung');
  assert.deepEqual(kafka.authors, [{ family: 'Kafka', given: 'Franz' }]);
  assert.equal(kafka.csl_type, 'book');
});

test('import ris: BOM+CRLF-Datei landet vollstaendig im Buch', async () => {
  const BOOK = seedBook({ id: 9402 }).bookId;
  const { json } = await importBib(BOOK, 'ris', RIS);
  assert.equal(json.total, 5);
  assert.equal(json.imported, 4);
  const rows = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json;
  assert.deepEqual(
    rows.map(r => r.csl_type).sort(),
    ['article', 'book', 'chapter', 'website']
  );
});

test('import zweimal: keine Duplikate, egal ob mit oder ohne Zitierschluessel', async () => {
  const BOOK = seedBook({ id: 9403 }).bookId;
  await importBib(BOOK);
  await importBib(BOOK, 'ris', RIS);
  const after1 = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json.length;

  const again = await importBib(BOOK);
  assert.equal(again.json.imported, 0);
  assert.equal(again.json.skipped, 6);
  const againRis = await importBib(BOOK, 'ris', RIS);
  assert.equal(againRis.json.imported, 0);
  assert.equal(againRis.json.skipped, 4);

  assert.equal((await srv.api('GET', `/sources?book_id=${BOOK}`)).json.length, after1);
});

test('import in ein zweites Buch ordnet die vorhandene Pool-Quelle zu', async () => {
  const A = seedBook({ id: 9404, name: 'Arbeit A' }).bookId;
  const B = seedBook({ id: 9405, name: 'Arbeit B' }).bookId;
  await importBib(A);

  const { json } = await importBib(B);
  assert.equal(json.imported, 0);
  assert.equal(json.skipped, 6);
  assert.equal(json.linked, 6, 'die Quellen muessen in Arbeit B sichtbar werden');
  assert.equal((await srv.api('GET', `/sources?book_id=${B}`)).json.length, 6);
  // Der Pool waechst dabei NICHT — es ist dieselbe Bibliothek.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 6);
});

test('import: Format, leerer Text und unlesbare Datei werden abgelehnt', async () => {
  const BOOK = seedBook({ id: 9406 }).bookId;
  assert.equal((await importBib(BOOK, 'endnote-xml', BIBTEX)).json.error_code, 'IMPORT_FORMAT_INVALID');
  assert.equal((await importBib(BOOK, 'bibtex', '   ')).json.error_code, 'IMPORT_TEXT_REQUIRED');
  assert.equal((await importBib(BOOK, 'bibtex', 'nur Prosa')).json.error_code, 'IMPORT_EMPTY');
  assert.equal((await srv.api('POST', '/sources/import', { format: 'bibtex', text: BIBTEX })).json.error_code, 'INVALID_ID');
  // Nichts davon darf etwas angelegt haben.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});

test('import: @string-Verdopplungskette endet als 400 IMPORT_EXPANSION_TOO_LARGE, nichts angelegt', async () => {
  const BOOK = seedBook({ id: 9407 }).bookId;
  let text = '@book{ok, title={Vorher}}\n@string{a0 = "xxxxxxxx"}\n';
  for (let i = 1; i <= 28; i++) text += `@string{a${i} = a${i - 1} # a${i - 1}}\n`;
  text += '@book{k, title = a28}\n';
  const r = await importBib(BOOK, 'bibtex', text);
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'IMPORT_EXPANSION_TOO_LARGE');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});

test('import: ohne Editor-Recht am Buch kein Import', async () => {
  const BOOK = seedBook({ id: 9407, user: 'owner@test.dev' }).bookId;
  srv.user = 'eindringling@test.dev';
  const { status } = await importBib(BOOK);
  assert.ok(status === 403 || status === 404, `unerwarteter Status ${status}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});

// ── GET /sources/lookup ──────────────────────────────────────────────────────

test('lookup: Parameter-Validierung', async () => {
  assert.equal((await srv.api('GET', '/sources/lookup')).json.error_code, 'LOOKUP_PARAM_REQUIRED');
  assert.equal((await srv.api('GET', '/sources/lookup?doi=10.1/x&isbn=9783596294367')).json.error_code, 'LOOKUP_PARAM_AMBIGUOUS');
  assert.equal((await srv.api('GET', '/sources/lookup?doi=quatsch')).json.error_code, 'INVALID_DOI');
  assert.equal((await srv.api('GET', '/sources/lookup?isbn=123')).json.error_code, 'INVALID_ISBN');
  // Eine durchgeschmuggelte URL ist kein DOI — SSRF-Zusage von lib/source-lookup.js.
  assert.equal((await srv.api('GET', '/sources/lookup?doi=http://169.254.169.254/latest/meta-data')).json.error_code, 'INVALID_DOI');
});

test('lookup: Treffer liefert einen Entwurf und speichert nichts', async () => {
  const message = {
    DOI: '10.1000/xyz123', type: 'journal-article', title: ['Ein Aufsatz'],
    'container-title': ['Eine Zeitschrift'], issued: { 'date-parts': [[2021, 5]] },
    author: [{ family: 'Müller', given: 'Hans' }],
  };
  const { status, json } = await withFetch(
    async (url) => {
      assert.match(url, /^https:\/\/api\.crossref\.org\/works\//);
      return jsonResponse({ message });
    },
    () => srv.api('GET', '/sources/lookup?doi=10.1000/xyz123')
  );
  assert.equal(status, 200);
  assert.equal(json.title, 'Ein Aufsatz');
  assert.equal(json.csl_type, 'article');
  assert.equal(json.year, '2021');
  assert.deepEqual(json.authors, [{ family: 'Müller', given: 'Hans' }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0, 'Lookup darf nichts anlegen');
});

test('lookup: kein Treffer → 404, Dienst weg → 502', async () => {
  const notFound = await withFetch(
    async () => jsonResponse(null, 404),
    () => srv.api('GET', '/sources/lookup?doi=10.1000/gibtesnicht')
  );
  assert.equal(notFound.status, 404);
  assert.equal(notFound.json.error_code, 'LOOKUP_NOT_FOUND');

  const dead = await withFetch(
    async () => { throw new TypeError('fetch failed'); },
    () => srv.api('GET', '/sources/lookup?doi=10.1000/xyz123')
  );
  assert.equal(dead.status, 502);
  assert.equal(dead.json.error_code, 'LOOKUP_UNAVAILABLE');
});

test('lookup: ISBN geht an OpenLibrary, leere Antwort ist kein Treffer', async () => {
  const isbn = '9783596294367';
  const hit = await withFetch(
    async (url) => {
      assert.match(url, /^https:\/\/openlibrary\.org\/api\/books\?/);
      assert.match(url, /bibkeys=ISBN%3A9783596294367/);
      return jsonResponse({ [`ISBN:${isbn}`]: { title: 'Der Prozess', authors: [{ name: 'Franz Kafka' }] } });
    },
    () => srv.api('GET', `/sources/lookup?isbn=978-3-596-29436-7`)
  );
  assert.equal(hit.status, 200);
  assert.equal(hit.json.title, 'Der Prozess');
  assert.equal(hit.json.isbn, isbn);
  assert.deepEqual(hit.json.authors, [{ family: 'Kafka', given: 'Franz' }]);

  const miss = await withFetch(
    async () => jsonResponse({}),
    () => srv.api('GET', `/sources/lookup?isbn=${isbn}`)
  );
  assert.equal(miss.status, 404);
});

// ── POST /sources/from-research ──────────────────────────────────────────────

async function makeItem(bookId, fields) {
  const { status, json } = await srv.api('POST', '/research', { book_id: bookId, ...fields });
  assert.equal(status, 200, JSON.stringify(json));
  return json;
}

test('from-research: URL-Fund wird zur Website-Quelle mit Abrufdatum', async () => {
  const BOOK = seedBook({ id: 9408 }).bookId;
  const item = await makeItem(BOOK, {
    kind: 'link',
    title: 'Prozessakten im Landesarchiv',
    source: 'Landesarchiv Baden, Findbuch B 44',
    urls: [{ url: 'https://archiv.example.org/b44' }, { url: 'https://zweite.example.org/x' }],
  });

  const { status, json } = await srv.api('POST', '/sources/from-research', { item_id: item.id });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.csl_type, 'website');
  assert.equal(json.title, 'Prozessakten im Landesarchiv');
  assert.equal(json.url, 'https://archiv.example.org/b44', 'die erste URL gewinnt');
  assert.equal(json.note, 'Landesarchiv Baden, Findbuch B 44');
  assert.match(json.accessed_at, /^\d{4}-\d{2}-\d{2}$/);

  // Dem Buch des Fundstuecks zugeordnet, und das Fundstueck bleibt unangetastet.
  assert.equal((await srv.api('GET', `/sources?book_id=${BOOK}`)).json.length, 1);
  const board = (await srv.api('GET', `/research?book_id=${BOOK}`)).json;
  assert.equal(board.find(i => i.id === item.id).title, 'Prozessakten im Landesarchiv');
});

test('from-research: url_id waehlt gezielt einen der Links', async () => {
  const BOOK = seedBook({ id: 9412 }).bookId;
  const item = await makeItem(BOOK, {
    kind: 'link',
    title: 'Prozessakten im Landesarchiv',
    urls: [
      { url: 'https://archiv.example.org/b44', label: 'Findbuch' },
      { url: 'https://zweite.example.org/x', label: 'Digitalisat' },
    ],
  });
  const zweite = (await srv.api('GET', `/research?book_id=${BOOK}`)).json
    .find(i => i.id === item.id).urls.find(u => u.url === 'https://zweite.example.org/x');

  const { status, json } = await srv.api('POST', '/sources/from-research', {
    item_id: item.id, url_id: zweite.url_id,
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.url, 'https://zweite.example.org/x', 'der gewaehlte Link, nicht der erste');
  assert.equal(json.csl_type, 'website');
  // Der Titel des Fundstuecks benennt das Werk; das Link-Label ist nur Fallback.
  assert.equal(json.title, 'Prozessakten im Landesarchiv');

  // Beide Links duerfen nebeneinander in der Bibliothek liegen (zwei Nachweise).
  const erste = (await srv.api('GET', `/research?book_id=${BOOK}`)).json
    .find(i => i.id === item.id).urls.find(u => u.url === 'https://archiv.example.org/b44');
  assert.equal((await srv.api('POST', '/sources/from-research', { item_id: item.id, url_id: erste.url_id })).status, 200);
  const urls = (await srv.api('GET', `/sources?book_id=${BOOK}`)).json.map(s => s.url).sort();
  assert.deepEqual(urls, ['https://archiv.example.org/b44', 'https://zweite.example.org/x']);
});

test('from-research: fremdes url_id faellt NICHT auf die erste URL zurueck', async () => {
  const BOOK = seedBook({ id: 9413 }).bookId;
  const ziel = await makeItem(BOOK, { title: 'Eigener Fund', urls: [{ url: 'https://a.example.org/1' }] });
  const fremd = await makeItem(BOOK, { title: 'Anderer Fund', urls: [{ url: 'https://b.example.org/2' }] });
  const fremdUrl = (await srv.api('GET', `/research?book_id=${BOOK}`)).json
    .find(i => i.id === fremd.id).urls[0];

  const { status, json } = await srv.api('POST', '/sources/from-research', {
    item_id: ziel.id, url_id: fremdUrl.url_id,
  });
  assert.equal(status, 404);
  assert.equal(json.error_code, 'RESEARCH_URL_NOT_FOUND');
  assert.equal((await srv.api('GET', `/sources?book_id=${BOOK}`)).json.length, 0, 'nichts angelegt');

  // Unbrauchbares url_id ist ein Fehler, kein stiller Fallback.
  assert.equal((await srv.api('POST', '/sources/from-research', { item_id: ziel.id, url_id: 'abc' })).json.error_code, 'INVALID_ID');
});

test('from-research: Link-Bezeichnung benennt eine Quelle, wenn das Fundstueck titellos ist', async () => {
  const BOOK = seedBook({ id: 9414 }).bookId;
  const item = await makeItem(BOOK, {
    kind: 'link',
    body: 'nur Fliesstext',
    urls: [{ url: 'https://c.example.org/3', label: 'Meier 2019: Verjaehrung' }],
  });
  const { status, json } = await srv.api('POST', '/sources/from-research', { item_id: item.id });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.title, 'Meier 2019: Verjaehrung');
});

test('from-research: Fund ohne URL laesst die Gattung offen und setzt kein Abrufdatum', async () => {
  const BOOK = seedBook({ id: 9409 }).bookId;
  const item = await makeItem(BOOK, { kind: 'quote', title: 'Randnotiz aus dem Findbuch' });
  const { json } = await srv.api('POST', '/sources/from-research', { item_id: item.id });
  assert.equal(json.csl_type, 'other');
  assert.equal(json.url, null);
  assert.equal(json.accessed_at, null);
});

test('from-research: Fund ohne Titel wird abgelehnt', async () => {
  const BOOK = seedBook({ id: 9410 }).bookId;
  const item = await makeItem(BOOK, { kind: 'note', body: 'nur Fliesstext, kein Titel' });
  const { status, json } = await srv.api('POST', '/sources/from-research', { item_id: item.id });
  assert.equal(status, 400);
  assert.equal(json.error_code, 'SOURCE_IDENTITY_REQ');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});

test('from-research: unbekanntes Item und fremdes Buch', async () => {
  const BOOK = seedBook({ id: 9411, user: 'owner@test.dev' }).bookId;
  assert.equal((await srv.api('POST', '/sources/from-research', { item_id: 999999 })).json.error_code, 'RESEARCH_ITEM_NOT_FOUND');
  assert.equal((await srv.api('POST', '/sources/from-research', { item_id: 'abc' })).json.error_code, 'INVALID_ID');

  srv.user = 'owner@test.dev';
  const item = await makeItem(BOOK, { title: 'Fremder Fund' });
  srv.user = 'eindringling@test.dev';
  const { status } = await srv.api('POST', '/sources/from-research', { item_id: item.id });
  assert.ok(status === 403 || status === 404, `unerwarteter Status ${status}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sources').get().n, 0);
});

// ── Fundstellen-Sichtbarkeit ────────────────────────────────────────────────
// Die buchuebergreifende Antwort (ohne `book_id`) ist nur fuer den Besitzer der
// Quelle. Sonst leitet ein Mitarbeiter, der nur EIN gemeinsames Buch sehen darf,
// aus der Quelle die Seiten- und Kapitelnamen der uebrigen Arbeiten ab.
test('citations: ohne book_id nur der Besitzer, mit book_id buch-skopiert', async () => {
  const PRIVAT = seedBook({ id: 9500, name: 'Private Dissertation' }).bookId;
  const GETEILT = seedBook({ id: 9501, name: 'Geteilter Blog' }).bookId;
  const { grantAccess } = require('../../db/book-access');
  grantAccess(GETEILT, 'mitarbeit@test.dev', 'editor', 'autor@test.dev');

  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position, updated_at) VALUES (?,?,?,?,?)')
    .run(95001, PRIVAT, 'Geheimes Kapitel 3', 1, NOW);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, position, updated_at) VALUES (?,?,?,?,?)')
    .run(95002, GETEILT, 'Blogpost', 1, NOW);

  const schema = require('../../db/schema');
  const src = schema.createSource('autor@test.dev', { title: 'In beiden zitiert' });
  schema.linkSource(PRIVAT, src.id, 'autor@test.dev');
  schema.linkSource(GETEILT, src.id, 'autor@test.dev');
  schema.replacePageCitations(95001, [{ sourceId: src.id, count: 1, firstOffset: 0 }]);
  schema.replacePageCitations(95002, [{ sourceId: src.id, count: 1, firstOffset: 0 }]);

  // Besitzer: sieht buchuebergreifend beide Fundstellen.
  const own = await srv.api('GET', `/sources/${src.id}/citations`);
  assert.equal(own.status, 200);
  assert.deepEqual(own.json.map(r => r.book_id).sort(), [PRIVAT, GETEILT].sort());

  // Mitarbeiter am geteilten Buch: buchuebergreifend verwehrt …
  srv.user = 'mitarbeit@test.dev';
  const cross = await srv.api('GET', `/sources/${src.id}/citations`);
  assert.equal(cross.status, 403);
  assert.equal(cross.json.error_code, 'NOT_SOURCE_OWNER');

  // … mit book_id sieht er genau das Buch, an dem er mitarbeitet.
  const scoped = await srv.api('GET', `/sources/${src.id}/citations?book_id=${GETEILT}`);
  assert.equal(scoped.status, 200);
  assert.deepEqual(scoped.json.map(r => r.page_name), ['Blogpost']);

  // … und nicht das andere.
  assert.equal((await srv.api('GET', `/sources/${src.id}/citations?book_id=${PRIVAT}`)).status, 403);
});

// ── Schlagworte ──────────────────────────────────────────────────────────────

test('tags: anlegen/aendern ueber die CRUD-Routen, Liste nur der eigenen Bibliothek, nur der Besitzer setzt', async () => {
  const BOOK = seedBook({ id: 9600 }).bookId;
  const { grantAccess } = require('../../db/book-access');
  grantAccess(BOOK, 'mitarbeit@test.dev', 'editor', 'autor@test.dev');

  const created = await srv.api('POST', '/sources', { book_id: BOOK, title: 'Scrum Guide', tags: ['ZHAW', ' zhaw ', 'Agil'] });
  assert.equal(created.status, 200, JSON.stringify(created.json));
  assert.deepEqual(created.json.tags, ['Agil', 'ZHAW']);

  const bad = await srv.api('PUT', `/sources/${created.json.id}`, { tags: 'ZHAW' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.params.field, 'tags');

  const upd = await srv.api('PUT', `/sources/${created.json.id}`, { tags: ['ZHAW', 'CAS AITPM'] });
  assert.deepEqual(upd.json.tags, ['CAS AITPM', 'ZHAW']);

  const list = await srv.api('GET', `/sources?book_id=${BOOK}`);
  assert.deepEqual(list.json[0].tags, ['CAS AITPM', 'ZHAW']);

  assert.deepEqual((await srv.api('GET', '/sources/tags')).json, [
    { tag: 'CAS AITPM', count: 1 },
    { tag: 'ZHAW', count: 1 },
  ]);

  // Co-Autor: sieht die Schlagworte an der Zeile, aber nicht in SEINER
  // Bibliotheksliste, und setzen darf er sie nicht.
  srv.user = 'mitarbeit@test.dev';
  assert.deepEqual((await srv.api('GET', `/sources?book_id=${BOOK}`)).json[0].tags, ['CAS AITPM', 'ZHAW']);
  assert.deepEqual((await srv.api('GET', '/sources/tags')).json, []);
  const foreign = await srv.api('PUT', `/sources/${created.json.id}`, { tags: [] });
  assert.equal(foreign.status, 403);
});
