'use strict';
// Integration test: routes/research.js (HTTP-Layer des Recherche-Boards).
// Schwerpunkt Verknüpfungen + Multi-URL — die untestete, branch-reiche Logik:
//   - POST/DELETE /:id/links inkl. BOOK_MISMATCH, INVALID_TARGET, Idempotenz
//   - GET ?linked=<kind>:<id>-Filter + sort=link:<dimension>
//   - /page-counts + /chapter-counts (Link-Aggregation)
//   - POST/PATCH urls (http(s)-only, Dedup, Reihenfolge)
//   - GET / als Geräte-Token-Lesepfad (Browser-Erweiterung): Scope-Gate,
//     reduzierte Ausgabeform, limit-Deckel
// Fährt den echten Router unter Express hoch (Fake-Session liefert den User),
// inklusive deviceScopeGate wie in server.js; ACL via grantAccess.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dbSeed = require('./_helpers/db-seed');

let ctx;
let db;
// srv.sessionExtra: Zusatzfelder am Session-User. Ein Geräte-Token setzt dort
// `via`/`scopes` — genau die zwei Felder, aus denen server.js seine Entscheidung
// zieht (lib/device-auth#tryDeviceAuth füllt sie im Betrieb).
let srv;
// Bücher, für die ein Bedeutungs-Index-Lauf angestossen wurde.
const autoIndexed = [];

const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: 'autor@test.dev', mount: (app) => {
    // Spion VOR dem Laden des Routers: research.js destrukturiert die Funktion.
    require('../../routes/jobs/embed-index').scheduleAutoIndex = (bookId) => autoIndexed.push(bookId);
    // Wie in server.js: direkt hinter dem Auth-Guard, vor jedem Route-Mount.
    app.use(require('../../lib/device-scopes').deviceScopeGate);
    app.use('/research', require('../../routes/research'));
  } });
});
test.after(async () => {
  if (srv) await srv.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = 'autor@test.dev';
  srv.sessionExtra = null;
  autoIndexed.length = 0;
  for (const t of ['chat_messages', 'chat_sessions', 'research_item_links', 'research_item_urls', 'research_items',
    'figure_scenes', 'locations', 'figures', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

// Buch + ACL + Kapitel/Seite/Figur/Ort. Gibt ids zurück.
function seedBook(bookId, user = 'autor@test.dev') {
  const { chapterId, pageId } = dbSeed.seedBook({ id: bookId, user, page: true, now: NOW });
  const figureId = db.prepare(
    `INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at) VALUES (?, ?, 'f1', 'Anna', 0, ?)`
  ).run(bookId, user, NOW).lastInsertRowid;
  const locationId = db.prepare(
    `INSERT INTO locations (book_id, user_email, loc_id, name, sort_order, updated_at) VALUES (?, ?, 'l1', 'Olten', 0, ?)`
  ).run(bookId, user, NOW).lastInsertRowid;
  return { chapterId, pageId, figureId, locationId };
}

function addPage(bookId, chapterId, name) {
  return Number(db.prepare(
    'INSERT INTO pages (book_id, page_name, chapter_id, position, updated_at) VALUES (?, ?, ?, 1, ?)'
  ).run(bookId, name, chapterId, NOW).lastInsertRowid);
}

async function createItem(bookId, fields = {}) {
  const { status, json } = await srv.api('POST', '/research', { book_id: bookId, title: 'Notiz', ...fields });
  assert.equal(status, 200, JSON.stringify(json));
  return json;
}

// ── Verknüpfungen ───────────────────────────────────────────────────────────

test('POST /:id/links: gültige Figur-Verknüpfung landet am Item', async () => {
  const BOOK = 8301;
  const { figureId } = seedBook(BOOK);
  const item = await createItem(BOOK);

  const { status, json } = await srv.api('POST', `/research/${item.id}/links`,
    { target_kind: 'figure', target_id: figureId });
  assert.equal(status, 200);
  assert.equal(json.links.length, 1);
  assert.equal(json.links[0].target_kind, 'figure');
  assert.equal(json.links[0].target_id, figureId);
  assert.equal(json.links[0].label, 'Anna');   // Label aus JOIN
});

test('POST /:id/links: erneut → idempotent (keine Dublette)', async () => {
  const BOOK = 8302;
  const { figureId } = seedBook(BOOK);
  const item = await createItem(BOOK);
  await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'figure', target_id: figureId });
  const second = await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'figure', target_id: figureId });
  assert.equal(second.status, 200);
  assert.equal(second.json.links.length, 1);
});

test('POST /:id/links: Ziel aus anderem Buch → BOOK_MISMATCH', async () => {
  const BOOK = 8303;
  seedBook(BOOK);
  const item = await createItem(BOOK);
  // Figur in einem zweiten Buch.
  const OTHER = 8399;
  dbSeed.seedBook({ id: OTHER, name: 'Fremd', user: null, now: NOW });
  const foreignFig = db.prepare(
    `INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, updated_at) VALUES (?, ?, 'x', 'Fremd', 0, ?)`
  ).run(OTHER, 'autor@test.dev', NOW).lastInsertRowid;

  const { status, json } = await srv.api('POST', `/research/${item.id}/links`,
    { target_kind: 'figure', target_id: foreignFig });
  assert.equal(status, 400);
  assert.equal(json.error_code, 'BOOK_MISMATCH');
});

test('POST /:id/links: unbekannter target_kind → INVALID_TARGET', async () => {
  const BOOK = 8304;
  seedBook(BOOK);
  const item = await createItem(BOOK);
  const { status, json } = await srv.api('POST', `/research/${item.id}/links`,
    { target_kind: 'banana', target_id: 1 });
  assert.equal(status, 400);
  assert.equal(json.error_code, 'INVALID_TARGET');
});

test('DELETE /:id/links/:linkId: entfernt die Verknüpfung', async () => {
  const BOOK = 8305;
  const { figureId } = seedBook(BOOK);
  const item = await createItem(BOOK);
  const linked = await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'figure', target_id: figureId });
  const linkId = linked.json.links[0].link_id;

  const { status, json } = await srv.api('DELETE', `/research/${item.id}/links/${linkId}`);
  assert.equal(status, 200);
  assert.equal(json.links.length, 0);
});

// Einabschnitts-Kapitel = ein Ort, kanonischer Anker ist der Abschnitt
// (db/research-items.js#addItemLink, wie lib/idee-anchor.js bei den Ideen).
test('POST /:id/links: Kapitel mit genau einem Abschnitt → Verknüpfung am Abschnitt', async () => {
  const BOOK = 8330;
  const { chapterId, pageId } = seedBook(BOOK);
  const item = await createItem(BOOK);
  const { status, json } = await srv.api('POST', `/research/${item.id}/links`,
    { target_kind: 'chapter', target_id: chapterId });
  assert.equal(status, 200);
  assert.equal(json.links.length, 1);
  assert.equal(json.links[0].target_kind, 'page');
  assert.equal(json.links[0].target_id, pageId);
  // Derselbe Ort über den Abschnitt: keine zweite Verknüpfung.
  const again = await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'page', target_id: pageId });
  assert.equal(again.json.links.length, 1);
});

test('POST /:id/links: Kapitel mit zwei Abschnitten bleibt Kapitel-Verknüpfung', async () => {
  const BOOK = 8331;
  const { chapterId } = seedBook(BOOK);
  addPage(BOOK, chapterId, 'Seite 2');
  const item = await createItem(BOOK);
  const { json } = await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'chapter', target_id: chapterId });
  assert.equal(json.links[0].target_kind, 'chapter');
  assert.equal(json.links[0].target_id, chapterId);
});

test('GET ?linked=: Einabschnitts-Kapitel und sein Abschnitt filtern denselben Ort', async () => {
  const BOOK = 8332;
  const { chapterId, pageId } = seedBook(BOOK);
  const neu = await createItem(BOOK, { title: 'Am Abschnitt' });
  await srv.api('POST', `/research/${neu.id}/links`, { target_kind: 'chapter', target_id: chapterId });
  // Älterer Link direkt am Kapitel (vor der Regel angelegt).
  const alt = await createItem(BOOK, { title: 'Am Kapitel' });
  db.prepare(`INSERT INTO research_item_links (item_id, target_kind, chapter_id, created_at) VALUES (?, 'chapter', ?, ?)`)
    .run(alt.id, chapterId, NOW);
  await createItem(BOOK, { title: 'Lose' });

  for (const linked of [`chapter:${chapterId}`, `page:${pageId}`]) {
    const { json } = await srv.api('GET', `/research?book_id=${BOOK}&linked=${linked}`);
    assert.deepEqual(json.map(r => r.title).sort(), ['Am Abschnitt', 'Am Kapitel'], linked);
  }
});

// ── Filter + Sortierung nach Verknüpfung ─────────────────────────────────────

test('GET ?linked=figure:<id>: nur verknüpfte Items', async () => {
  const BOOK = 8306;
  const { figureId } = seedBook(BOOK);
  const linkedItem = await createItem(BOOK, { title: 'Verknüpft' });
  await createItem(BOOK, { title: 'Lose' });
  await srv.api('POST', `/research/${linkedItem.id}/links`, { target_kind: 'figure', target_id: figureId });

  const { status, json } = await srv.api('GET', `/research?book_id=${BOOK}&linked=figure:${figureId}`);
  assert.equal(status, 200);
  assert.equal(json.length, 1);
  assert.equal(json[0].title, 'Verknüpft');
});

test('GET ?sort=link:figure: Verknüpfte vor Unverknüpften', async () => {
  const BOOK = 8307;
  const { figureId } = seedBook(BOOK);
  await createItem(BOOK, { title: 'Lose' });
  const linkedItem = await createItem(BOOK, { title: 'Verknüpft' });
  await srv.api('POST', `/research/${linkedItem.id}/links`, { target_kind: 'figure', target_id: figureId });

  const { json } = await srv.api('GET', `/research?book_id=${BOOK}&sort=link:figure`);
  assert.equal(json.length, 2);
  assert.equal(json[0].title, 'Verknüpft');   // link_rank gesetzt → vor NULL
  assert.equal(json[1].title, 'Lose');
});

test('GET /page-counts + /chapter-counts: zählen verknüpfte, nicht-archivierte Items', async () => {
  const BOOK = 8308;
  const { pageId, chapterId } = seedBook(BOOK);
  addPage(BOOK, chapterId, 'Seite 2');   // zwei Abschnitte: Kapitel ist ein eigener Ort
  const a = await createItem(BOOK);
  const b = await createItem(BOOK);
  await srv.api('POST', `/research/${a.id}/links`, { target_kind: 'page', target_id: pageId });
  await srv.api('POST', `/research/${b.id}/links`, { target_kind: 'page', target_id: pageId });
  await srv.api('POST', `/research/${a.id}/links`, { target_kind: 'chapter', target_id: chapterId });

  const pc = await srv.api('GET', `/research/page-counts?book_id=${BOOK}`);
  assert.equal(pc.json[pageId], 2);
  const cc = await srv.api('GET', `/research/chapter-counts?book_id=${BOOK}`);
  assert.equal(cc.json[chapterId], 1);

  // Archivieren → fällt aus den Counts.
  await srv.api('PATCH', `/research/${a.id}`, { archived: true });
  const pc2 = await srv.api('GET', `/research/page-counts?book_id=${BOOK}`);
  assert.equal(pc2.json[pageId], 1);
});

test('GET /page-counts + /chapter-counts: nur offene Stufen zählen, eingearbeitet und verworfen nicht', async () => {
  const BOOK = 8390;
  const { pageId, chapterId } = seedBook(BOOK);
  addPage(BOOK, chapterId, 'Seite 2');
  const item = await createItem(BOOK);
  await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'page', target_id: pageId });
  await srv.api('POST', `/research/${item.id}/links`, { target_kind: 'chapter', target_id: chapterId });

  for (const [status, n] of [['in_arbeit', 1], ['eingearbeitet', undefined], ['verworfen', undefined], ['offen', 1]]) {
    await srv.api('PATCH', `/research/${item.id}`, { status });
    const pc = await srv.api('GET', `/research/page-counts?book_id=${BOOK}`);
    const cc = await srv.api('GET', `/research/chapter-counts?book_id=${BOOK}`);
    assert.equal(pc.json[pageId], n, `Abschnitt, ${status}`);
    assert.equal(cc.json[chapterId], n, `Kapitel, ${status}`);
  }
});

test('GET /count: Bestand ohne Filter, aktiv und archiviert getrennt', async () => {
  const BOOK = 8319;
  seedBook(BOOK);
  const empty = await srv.api('GET', `/research/count?book_id=${BOOK}`);
  assert.deepEqual(empty.json, { active: 0, archived: 0 });
  const a = await createItem(BOOK);
  await createItem(BOOK);
  await srv.api('PATCH', `/research/${a.id}`, { archived: true });
  const r = await srv.api('GET', `/research/count?book_id=${BOOK}`);
  assert.deepEqual(r.json, { active: 1, archived: 1 });
  const bad = await srv.api('GET', '/research/count');
  assert.equal(bad.status, 400);
});

// ── Multi-URL (frisch eingeführt) ────────────────────────────────────────────

test('POST /: urls — nur http(s), dedupliziert, Reihenfolge erhalten', async () => {
  const BOOK = 8309;
  seedBook(BOOK);
  const item = await createItem(BOOK, {
    kind: 'link',
    urls: [
      { url: 'https://a.example', label: 'A' },
      'http://b.example',
      'https://a.example',       // Dublette → verworfen (nicht-http → 400, siehe research-hardening)
    ],
  });
  assert.equal(item.urls.length, 2);
  assert.equal(item.urls[0].url, 'https://a.example');
  assert.equal(item.urls[0].label, 'A');
  assert.equal(item.urls[1].url, 'http://b.example');
});

test('PATCH /:id: urls werden komplett ersetzt', async () => {
  const BOOK = 8310;
  seedBook(BOOK);
  const item = await createItem(BOOK, { kind: 'link', urls: ['https://old.example'] });
  const { status, json } = await srv.api('PATCH', `/research/${item.id}`, { urls: ['https://new.example'] });
  assert.equal(status, 200);
  assert.equal(json.urls.length, 1);
  assert.equal(json.urls[0].url, 'https://new.example');
});

test('POST /: leeres Item (kein Titel/Body/URL) → EMPTY', async () => {
  const BOOK = 8311;
  seedBook(BOOK);
  const { status, json } = await srv.api('POST', '/research', { book_id: BOOK, title: '', body: '' });
  assert.equal(status, 400);
  assert.equal(json.error_code, 'EMPTY');
});

// ── ACL ──────────────────────────────────────────────────────────────────────

test('GET /: ohne Buchzugriff → 403', async () => {
  const BOOK = 8312;
  seedBook(BOOK);               // Zugriff nur für autor@test.dev
  srv.user = 'eindringling@test.dev';
  const { status } = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(status, 403);
});

// ── Geräte-Token-Lesepfad (Browser-Erweiterung) ──────────────────────────────
// Vertrag für `schreibwerkstatt-browser-extension`: GET /research liest den
// Bestand eines Buchs, damit das Popup vor dem Erfassen (und das Warteschlangen-
// Fenster) prüfen kann, ob eine Seite schon drin ist. Gegated auf `content:read`,
// Buch-ACL wie bei einer Session, reduzierte Ausgabeform.

const { TOKEN_KINDS, READ_SCOPE, CAPTURE_SCOPE } = require('../../lib/device-scopes');

/** Session-User, wie tryDeviceAuth ihn für ein Token dieser Art aufsetzt. */
function asDevice(scopes = TOKEN_KINDS.capture) {
  srv.sessionExtra = { via: 'device_token', scopes, tokenId: 1 };
}

test('Device-Token: GET / liefert die reduzierte Client-Form ohne body', async () => {
  const BOOK = 8320;
  seedBook(BOOK);
  const long = 'Lange Passage. '.repeat(400);   // > 200 Zeichen Snippet-Deckel
  await createItem(BOOK, {
    kind: 'link', title: 'Erfasste Seite', body: long, source: 'example.com',
    urls: [{ url: 'https://example.com/artikel', label: 'Artikel' }],
    tags: ['recherche'],
  });

  asDevice();
  const { status, json } = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(status, 200);
  assert.equal(json.length, 1);
  const it = json[0];
  assert.deepEqual(Object.keys(it).sort(), [
    'body_snippet', 'created_at', 'id', 'kind', 'source', 'title', 'updated_at', 'urls',
  ]);
  assert.equal(it.title, 'Erfasste Seite');
  assert.equal(it.kind, 'link');
  assert.equal(it.source, 'example.com');
  assert.equal(it.body, undefined);
  assert.ok(it.body_snippet.length <= 200);
  // Die URL ist der Grund für den Lesepfad — ohne sie ist keine Seite erkennbar.
  assert.deepEqual(it.urls, [{ url: 'https://example.com/artikel', label: 'Artikel' }]);
});

test('Session: GET / bleibt unverändert (voller body, kein Deckel)', async () => {
  const BOOK = 8321;
  seedBook(BOOK);
  for (let i = 0; i < 60; i++) await createItem(BOOK, { title: `Notiz ${i}`, body: 'Volltext' });

  const { status, json } = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(status, 200);
  assert.equal(json.length, 60, 'die SPA lädt das Board ungedeckelt');
  assert.equal(json[0].body, 'Volltext');
  assert.ok('tags' in json[0] && 'links' in json[0]);
});

test('Device-Token: Default-Limit 50, limit-Parameter greift, Max 200', async () => {
  const BOOK = 8322;
  seedBook(BOOK);
  for (let i = 0; i < 60; i++) await createItem(BOOK, { title: `Notiz ${i}` });

  asDevice();
  const dflt = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(dflt.json.length, 50);

  const small = await srv.api('GET', `/research?book_id=${BOOK}&limit=5`);
  assert.equal(small.json.length, 5);

  // Über dem Maximum → auf 200 geklemmt (hier: alle 60 vorhandenen).
  const big = await srv.api('GET', `/research?book_id=${BOOK}&limit=9999`);
  assert.equal(big.json.length, 60);

  // Unsinniger Wert → Default, kein 400.
  const junk = await srv.api('GET', `/research?book_id=${BOOK}&limit=abc`);
  assert.equal(junk.status, 200);
  assert.equal(junk.json.length, 50);
});

test('Device-Token: q sucht im FTS-Index, kind filtert', async () => {
  const BOOK = 8323;
  seedBook(BOOK);
  await createItem(BOOK, { kind: 'note', title: 'Hummelflug', body: 'Insektenkunde' });
  await createItem(BOOK, { kind: 'link', title: 'Nashorn', body: 'Zoologie' });

  asDevice();
  const hit = await srv.api('GET', `/research?book_id=${BOOK}&q=Hummelflug`);
  assert.equal(hit.status, 200);
  assert.equal(hit.json.length, 1);
  assert.equal(hit.json[0].title, 'Hummelflug');

  const miss = await srv.api('GET', `/research?book_id=${BOOK}&q=Nichtvorhanden`);
  assert.deepEqual(miss.json, []);

  const byKind = await srv.api('GET', `/research?book_id=${BOOK}&kind=link`);
  assert.equal(byKind.json.length, 1);
  assert.equal(byKind.json[0].kind, 'link');
});

test('Device-Token: fehlendes book_id → INVALID_ID', async () => {
  asDevice();
  const { status, json } = await srv.api('GET', '/research');
  assert.equal(status, 400);
  assert.equal(json.error_code, 'INVALID_ID');
});

test('Device-Token: Buch-ACL greift wie bei einer Session → 403', async () => {
  const BOOK = 8324;
  seedBook(BOOK);                       // Zugriff nur für autor@test.dev
  srv.user = 'fremder@test.dev';
  asDevice();
  const { status } = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(status, 403);
});

test('Token ohne Lese-Scope → DEVICE_SCOPE_FORBIDDEN, Route läuft gar nicht an', async () => {
  const BOOK = 8325;
  seedBook(BOOK);
  asDevice(CAPTURE_SCOPE);              // schreiben ja, lesen nein
  const { status, json } = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(status, 403);
  assert.equal(json.error_code, 'DEVICE_SCOPE_FORBIDDEN');
});

test('Nur-Lese-Token: liest, darf aber nicht schreiben', async () => {
  const BOOK = 8326;
  seedBook(BOOK);
  await createItem(BOOK, { title: 'Bestand' });

  asDevice(READ_SCOPE);
  const read = await srv.api('GET', `/research?book_id=${BOOK}`);
  assert.equal(read.status, 200);
  assert.equal(read.json.length, 1);

  const write = await srv.api('POST', '/research', { book_id: BOOK, title: 'Neu' });
  assert.equal(write.status, 403);
  assert.equal(write.json.error_code, 'DEVICE_SCOPE_FORBIDDEN');

  const del = await srv.api('DELETE', `/research/${read.json[0].id}`);
  assert.equal(del.status, 403);
});

// ── Link scrapen (POST /:id/scrape) ─────────────────────────────────────────
// Der Weg fuer Links, die ohne Text ankommen (aus der Android-App geteilt).
// Die Extraktion selbst deckt tests/unit/url-scrape.test.mjs; hier steht die
// UEBERNAHME-Regel: was wird gefuellt, was bleibt stehen, was meldet die Antwort.
//
// `globalThis.fetch` wird nur fuer den Ziel-Host ersetzt — die srv.api()-Requests
// dieses Tests laufen selbst ueber fetch gegen 127.0.0.1 und muessen durch.

const SCRAPE_HOST = 'https://zeitung.test';
const SCRAPE_PAGE = `<!doctype html><html lang="de"><head>
  <meta property="og:title" content="Die Prozessakten von 1892">
  <meta name="description" content="Ein Fund im Landesarchiv.">
  <meta property="og:site_name" content="Beispielzeitung">
</head><body><article>
  <p>Im Keller lagen sie über hundert Jahre, und niemand hatte je hineingesehen.</p>
  <p>${'Ein zweiter Absatz, lang genug fuer die Substanz-Schwelle des Kandidaten. '.repeat(4)}</p>
</article></body></html>`;

let scrapeReply = null;   // (url) => Response-artiges Objekt, oder null für 200/HTML
let scrapeCalls = [];

function installScrapeStub() {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (!u.startsWith(SCRAPE_HOST)) return orig(url, opts);
    scrapeCalls.push(u);
    if (scrapeReply) return scrapeReply(u);
    const h = new Map([['content-type', 'text/html; charset=utf-8']]);
    return {
      ok: true, status: 200,
      headers: { get: (k) => h.get(k.toLowerCase()) ?? null },
      arrayBuffer: async () => Buffer.from(SCRAPE_PAGE, 'utf8'),
    };
  };
  return () => { globalThis.fetch = orig; };
}

// Reserved-TLD-Host (.test) loest per DNS nicht auf — derselbe Seam, den die
// Blog-Sync-Tests nutzen (lib/ssrf-guard.js).
process.env.SSRF_SKIP_DNS_CHECK = '1';

test.beforeEach(() => { scrapeReply = null; scrapeCalls = []; });

test('POST /:id/scrape: leeres Fundstueck bekommt Titel, Text, Herkunft und Linkbezeichnung', async () => {
  const BOOK = 8330;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, { kind: 'link', title: '', urls: [{ url: `${SCRAPE_HOST}/a` }] });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 200, JSON.stringify(json));
    assert.deepEqual(json.filled.slice().sort(), ['body', 'source', 'title', 'url_label']);
    assert.deepEqual(json.skipped, []);
    assert.equal(json.item.title, 'Die Prozessakten von 1892');
    assert.equal(json.item.source, 'Beispielzeitung');
    // Beschreibung fuehrt, Haupttext folgt.
    assert.match(json.item.body, /^Ein Fund im Landesarchiv\.\n\nIm Keller lagen sie/);
    // Die nackte URL aus der Teilen-Funktion wird lesbar benannt …
    assert.equal(json.item.urls[0].label, 'Die Prozessakten von 1892');
    // … ohne dass sie eine neue url_id bekommt (das Frontend haelt sie als x-for-key).
    assert.equal(json.item.urls[0].url_id, item.urls[0].url_id);
  } finally { restore(); }
});

test('POST /:id/scrape: vorhandener Text bleibt stehen und wird gemeldet', async () => {
  const BOOK = 8331;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, {
      kind: 'link', title: 'Meine eigene Ueberschrift', body: 'Handgeschriebene Notiz.',
      urls: [{ url: `${SCRAPE_HOST}/a` }],
    });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 200);
    assert.deepEqual(json.skipped.slice().sort(), ['body', 'title']);
    assert.equal(json.item.title, 'Meine eigene Ueberschrift');
    assert.equal(json.item.body, 'Handgeschriebene Notiz.');
    // Was leer war, wird trotzdem gefuellt — der Knopf ist nicht alles-oder-nichts.
    assert.ok(json.filled.includes('source'));
  } finally { restore(); }
});

test('POST /:id/scrape: overwrite ersetzt, aber nur auf ausdrueckliche Ansage', async () => {
  const BOOK = 8332;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, {
      kind: 'link', title: 'Alt', body: 'Alter Text.', urls: [{ url: `${SCRAPE_HOST}/a` }],
    });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, { overwrite: true });
    assert.equal(status, 200);
    assert.equal(json.item.title, 'Die Prozessakten von 1892');
    assert.match(json.item.body, /Im Keller lagen sie/);
    assert.deepEqual(json.skipped, []);
  } finally { restore(); }
});

test('POST /:id/scrape: url_id waehlt den Link — nicht den ersten', async () => {
  const BOOK = 8333;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, {
      kind: 'link', title: '',
      urls: [{ url: 'https://ignoriert.test/x' }, { url: `${SCRAPE_HOST}/gewuenscht` }],
    });
    const { status } = await srv.api('POST', `/research/${item.id}/scrape`,
      { url_id: item.urls[1].url_id });
    assert.equal(status, 200);
    assert.deepEqual(scrapeCalls, [`${SCRAPE_HOST}/gewuenscht`]);
  } finally { restore(); }
});

test('POST /:id/scrape: Fundstueck ohne Link → NO_URL, kein Request', async () => {
  const BOOK = 8334;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, { title: 'Reine Notiz' });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 400);
    assert.equal(json.error_code, 'NO_URL');
    assert.deepEqual(scrapeCalls, []);
  } finally { restore(); }
});

test('POST /:id/scrape: Seite ohne Inhalt → 422 SCRAPE_EMPTY, Fundstueck unberuehrt', async () => {
  const BOOK = 8335;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    // Der typische Fall: eine Seite, die ihren Text erst im Browser zusammensetzt.
    scrapeReply = () => ({
      ok: true, status: 200,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/html' : null) },
      arrayBuffer: async () => Buffer.from('<html><body><div id="app"></div></body></html>', 'utf8'),
    });
    const item = await createItem(BOOK, { kind: 'link', title: '', urls: [{ url: `${SCRAPE_HOST}/spa` }] });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 422);
    assert.equal(json.error_code, 'SCRAPE_EMPTY');
    const after = await srv.api('GET', `/research?book_id=${BOOK}`);
    assert.equal(after.json[0].body, null);
  } finally { restore(); }
});

test('POST /:id/scrape: HTTP-Fehler des Ziels ist 502, kein 500', async () => {
  const BOOK = 8336;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    scrapeReply = () => ({ ok: false, status: 503, headers: { get: () => null } });
    const item = await createItem(BOOK, { kind: 'link', title: '', urls: [{ url: `${SCRAPE_HOST}/weg` }] });
    const { status, json } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 502);
    assert.equal(json.error_code, 'SCRAPE_HTTP_ERROR');
  } finally { restore(); }
});

test('POST /:id/scrape: fremdes Buch → ACL greift vor dem Request', async () => {
  const BOOK = 8337;
  seedBook(BOOK);
  const restore = installScrapeStub();
  try {
    const item = await createItem(BOOK, { kind: 'link', title: '', urls: [{ url: `${SCRAPE_HOST}/a` }] });
    srv.user = 'owner@test.dev';
    const { status } = await srv.api('POST', `/research/${item.id}/scrape`, {});
    assert.equal(status, 403);
    assert.deepEqual(scrapeCalls, [], 'ohne Recht geht kein Request raus');
  } finally { restore(); }
});

// ── Dubletten: POST / mit schon erfasster URL ───────────────────────────────

test('POST /: gleiche URL im selben Buch → 409 DUPLICATE_URL mit existing_id', async () => {
  const BOOK = 8330;
  seedBook(BOOK);
  const first = await createItem(BOOK, { kind: 'link', urls: ['https://www.example.org/artikel/?utm_source=x'] });
  // Normalisiert gleich (www., Trailing-Slash, Tracking-Parameter, http/https).
  const { status, json } = await srv.api('POST', '/research', {
    book_id: BOOK, kind: 'link', title: 'Nochmal', urls: ['http://example.org/artikel'],
  });
  assert.equal(status, 409);
  assert.equal(json.error_code, 'DUPLICATE_URL');
  assert.equal(json.existing_id, first.id);
  assert.equal(json.params.existing_id, first.id);
  const n = db.prepare('SELECT COUNT(*) AS n FROM research_items WHERE book_id = ?').get(BOOK).n;
  assert.equal(n, 1, 'kein zweites Fundstück angelegt');
});

test('POST /: allow_duplicate übersteuert den 409 (zwei Zitate derselben Seite)', async () => {
  const BOOK = 8331;
  seedBook(BOOK);
  await createItem(BOOK, { kind: 'quote', body: 'Zitat A', urls: ['https://example.org/a'] });
  const { status, json } = await srv.api('POST', '/research', {
    book_id: BOOK, kind: 'quote', body: 'Zitat B', urls: ['https://example.org/a'], allow_duplicate: true,
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.urls[0].url, 'https://example.org/a');
});

test('POST /: gleiche URL in anderem Buch oder an archiviertem Fundstück → kein 409', async () => {
  const A = 8332; const B = 8333;
  seedBook(A); seedBook(B);
  const a = await createItem(A, { kind: 'link', urls: ['https://example.org/x'] });
  await createItem(B, { kind: 'link', urls: ['https://example.org/x'] });
  db.prepare('UPDATE research_items SET archived = 1 WHERE id = ?').run(a.id);
  await createItem(A, { kind: 'link', urls: ['https://example.org/x'] });
});

// ── Chat-Vorschlag speichern (POST /chat-proposal) ──────────────────────────

function seedResearchMessage(bookId, proposals, user = 'autor@test.dev') {
  const sid = db.prepare(
    "INSERT INTO chat_sessions (book_id, kind, user_email, created_at, last_message_at) VALUES (?, 'research', ?, ?, ?)"
  ).run(bookId, user, NOW, NOW).lastInsertRowid;
  const mid = db.prepare(
    "INSERT INTO chat_messages (session_id, role, content, context_info, created_at) VALUES (?, 'assistant', 'Antwort', ?, ?)"
  ).run(sid, JSON.stringify({ mode: 'research', proposals }), NOW).lastInsertRowid;
  return mid;
}

test('POST /chat-proposal: speichert mit Bearbeitung + Kontext-Link und persistiert saved_item_id', async () => {
  const BOOK = 8340;
  const { pageId } = seedBook(BOOK);
  const mid = seedResearchMessage(BOOK, [
    { kind: 'fact', title: 'Roh', body: 'Inhalt', urls: [{ url: 'https://example.org/f', label: 'F' }], tags: ['alt'] },
  ]);
  const { status, json } = await srv.api('POST', '/research/chat-proposal', {
    message_id: mid, index: 0,
    edits: { title: 'Bearbeitet', kind: 'note', tags: ['neu'] },
    link: { target_kind: 'page', target_id: pageId },
  });
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.item.title, 'Bearbeitet');
  assert.equal(json.item.kind, 'note');
  assert.deepEqual(json.item.tags, ['neu']);
  assert.equal(json.item.links.length, 1);
  assert.equal(json.item.links[0].target_kind, 'page');
  const ci = JSON.parse(db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(mid).context_info);
  assert.equal(ci.proposals[0].saved_item_id, json.item.id);

  // Zweiter Klick: kein zweites Fundstück.
  const again = await srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0 });
  assert.equal(again.status, 409);
  assert.equal(again.json.error_code, 'ALREADY_SAVED');
  assert.equal(again.json.item_id, json.item.id);
});

test('POST /chat-proposal: URL schon im Board → 409 DUPLICATE_URL, allow_duplicate speichert', async () => {
  const BOOK = 8341;
  seedBook(BOOK);
  const existing = await createItem(BOOK, { kind: 'link', urls: ['https://example.org/d'] });
  const mid = seedResearchMessage(BOOK, [{ kind: 'link', title: 'D', urls: [{ url: 'https://example.org/d' }] }]);
  const r1 = await srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0 });
  assert.equal(r1.status, 409);
  assert.equal(r1.json.existing_id, existing.id);
  const r2 = await srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0, allow_duplicate: true });
  assert.equal(r2.status, 200);
  assert.notEqual(r2.json.item.id, existing.id);
});

test('POST /chat-proposal: fremde Session → 404, ungültiger Index → 404', async () => {
  const BOOK = 8342;
  seedBook(BOOK);
  grantAccessFor(BOOK, 'owner@test.dev');
  const mid = seedResearchMessage(BOOK, [{ kind: 'note', title: 'X', body: 'y' }], 'owner@test.dev');
  const r1 = await srv.api('POST', '/research/chat-proposal', { message_id: mid, index: 0 });
  assert.equal(r1.status, 404);
  assert.equal(r1.json.error_code, 'PROPOSAL_NOT_FOUND');
  const own = seedResearchMessage(BOOK, [{ kind: 'note', title: 'X', body: 'y' }]);
  const r2 = await srv.api('POST', '/research/chat-proposal', { message_id: own, index: 3 });
  assert.equal(r2.status, 404);
});

function grantAccessFor(bookId, user) {
  require('../../db/book-access').grantAccess(bookId, user, 'editor', user);
}

// ── Mehrfachauswahl + Status-Zuschreibung ───────────────────────────────────

test('PATCH status: hält fest, wer und wann (status_by nur für existierende Konten)', async () => {
  seedBook(4401);
  db.prepare("INSERT OR IGNORE INTO app_users (email) VALUES ('autor@test.dev')").run();
  db.prepare("UPDATE app_users SET display_name = 'Autorin' WHERE email = 'autor@test.dev'").run();
  const it = await createItem(4401);
  const { status, json } = await srv.api('PATCH', `/research/${it.id}`, { status: 'eingearbeitet' });
  assert.equal(status, 200);
  assert.equal(json.status, 'eingearbeitet');
  assert.equal(json.status_by, 'autor@test.dev');
  assert.equal(json.status_by_name, 'Autorin');
  assert.match(json.status_at, /Z$/);
  assert.equal((await srv.api('PATCH', `/research/${it.id}`, { status: 'quatsch' })).status, 400);
});

test('POST /bulk: Status, Tag, Archiv, Verknüpfung, Löschen — nur Fundstücke des Buchs', async () => {
  const ids = seedBook(4402);
  seedBook(4403);
  const a = await createItem(4402, { title: 'A' });
  const b = await createItem(4402, { title: 'B' });
  const foreign = await createItem(4403, { title: 'Fremd' });
  const all = [a.id, b.id, foreign.id];

  let r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: all, action: 'status', status: 'in_arbeit' });
  assert.deepEqual(r.json, { ok: true, count: 2 });
  assert.equal(db.prepare('SELECT status FROM research_items WHERE id = ?').get(foreign.id).status, 'offen', 'fremdes Buch unberührt');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_items WHERE book_id = 4402 AND status = ?').get('in_arbeit').n, 2);

  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: all, action: 'add_tag', tag: 'Rom' });
  assert.equal(r.json.count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM research_item_tags WHERE tag = 'rom' OR tag = 'Rom'").get().n, 2);

  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [a.id, b.id], action: 'link', target_kind: 'page', target_id: ids.pageId });
  assert.equal(r.json.count, 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM research_item_links WHERE target_kind = 'page' AND page_id = ?").get(ids.pageId).n, 2);

  // unlink: Gegenstück zu link (Rückgängig der Karte) — löst nur diese Kante.
  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [a.id], action: 'unlink', target_kind: 'page', target_id: ids.pageId });
  assert.equal(r.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM research_item_links WHERE target_kind = 'page' AND page_id = ?").get(ids.pageId).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM research_item_links WHERE item_id = ?").get(b.id).n, 1, 'b bleibt verknüpft');
  assert.equal((await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [a.id], action: 'unlink', target_kind: 'nope', target_id: 1 })).status, 400);

  // Ziel aus fremdem Buch → ganze Aktion zurück, nichts verknüpft.
  const other = db.prepare('SELECT page_id FROM pages WHERE book_id = 4403').get().page_id;
  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [a.id, b.id], action: 'link', target_kind: 'page', target_id: other });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'BOOK_MISMATCH');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_item_links WHERE page_id = ?').get(other).n, 0);

  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [a.id], action: 'archive' });
  assert.equal(db.prepare('SELECT archived FROM research_items WHERE id = ?').get(a.id).archived, 1);

  r = await srv.api('POST', '/research/bulk', { book_id: 4402, ids: all, action: 'delete' });
  assert.equal(r.json.count, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_items').get().n, 1, 'nur das fremde bleibt');

  assert.equal((await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [1], action: 'nope' })).status, 400);
  assert.equal((await srv.api('POST', '/research/bulk', { book_id: 4402, ids: [1], action: 'status', status: 'x' })).status, 400);
});

test('POST /bulk: ohne Buchzugriff → 403', async () => {
  seedBook(4404);
  srv.user = 'eindringling@test.dev';
  const r = await srv.api('POST', '/research/bulk', { book_id: 4404, ids: [1], action: 'archive' });
  assert.equal(r.status, 403);
});

test('Bedeutungs-Index: Anlegen und Textänderung stossen ihn an, Anheften nicht', async () => {
  seedBook(7301);
  const item = await createItem(7301, { body: 'Erste Fassung' });
  assert.deepEqual(autoIndexed, [7301]);
  autoIndexed.length = 0;
  assert.equal((await srv.api('PATCH', `/research/${item.id}`, { pinned: true })).status, 200);
  assert.deepEqual(autoIndexed, [], 'Schalter stehen nicht im Index');
  assert.equal((await srv.api('PATCH', `/research/${item.id}`, { body: 'Zweite Fassung' })).status, 200);
  assert.deepEqual(autoIndexed, [7301]);
});

// ── Reihenfolge in der Status-Spalte ────────────────────────────────────────

async function ranksOf(bookId) {
  const rows = (await srv.api('GET', `/research?book_id=${bookId}&archived=1`)).json;
  return new Map(rows.map(r => [r.id, r.sort_order]));
}
const byRank = (ranks, ids) => [...ids].sort((x, y) => ranks.get(x) - ranks.get(y));

test('PUT /order: Drop ordnet die ganze Spalte, Ausgeblendetes behält seinen Platz', async () => {
  seedBook(4410);
  const ids = [];
  for (const title of ['a', 'b', 'c', 'd']) ids.push((await createItem(4410, { title })).id);
  const [a, b, c, d] = ids;
  // Ausgangslage a b c d, dann archiviert b (in der Ansicht unsichtbar).
  await srv.api('PUT', '/research/order', { book_id: 4410, ranks: ids.map((id, i) => ({ id, sort_order: i + 1 })) });
  await srv.api('PATCH', `/research/${b}`, { archived: true });
  const stamp = db.prepare('SELECT updated_at FROM research_items WHERE id = ?').get(d).updated_at;

  const r = await srv.api('PUT', '/research/order', { book_id: 4410, moved_id: d, ids: [d, a, c] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(byRank(await ranksOf(4410), ids), [d, a, b, c]);
  assert.equal(db.prepare('SELECT updated_at FROM research_items WHERE id = ?').get(d).updated_at, stamp);

  // `before` dreht genau zurück.
  await srv.api('PUT', '/research/order', { book_id: 4410, ranks: r.json.before });
  assert.deepEqual(byRank(await ranksOf(4410), ids), [a, b, c, d]);
});

test('PUT /order: mit status wechselt die Spalte im selben Request; Statuswechsel allein setzt den Rang auf 0', async () => {
  seedBook(4411);
  const a = (await createItem(4411, { title: 'a' })).id;
  const b = (await createItem(4411, { title: 'b' })).id;
  const c = (await createItem(4411, { title: 'c' })).id;
  await srv.api('PATCH', `/research/${a}`, { status: 'in_arbeit' });
  await srv.api('PATCH', `/research/${b}`, { status: 'in_arbeit' });
  const r = await srv.api('PUT', '/research/order', { book_id: 4411, moved_id: c, ids: [b, c, a], status: 'in_arbeit' });
  assert.equal(r.json.item.status, 'in_arbeit');
  assert.ok(r.json.item.status_at);
  assert.deepEqual(byRank(await ranksOf(4411), [a, b, c]), [b, c, a]);

  await srv.api('PATCH', `/research/${c}`, { status: 'in_arbeit' });
  assert.equal((await ranksOf(4411)).get(c), 2, 'gleiche Stufe behält den Platz');
  await srv.api('PATCH', `/research/${c}`, { status: 'offen' });
  assert.equal((await ranksOf(4411)).get(c), 0);
});

test('PUT /order: Angeheftete bleiben vorn; fremde IDs und kaputte Bodies', async () => {
  seedBook(4412);
  const a = (await createItem(4412, { title: 'a' })).id;
  const p = (await createItem(4412, { title: 'p' })).id;
  await srv.api('PATCH', `/research/${p}`, { pinned: true });
  await srv.api('PUT', '/research/order', { book_id: 4412, moved_id: a, ids: [a, p] });
  assert.deepEqual(byRank(await ranksOf(4412), [a, p]), [p, a]);

  seedBook(4413);
  const fremd = (await createItem(4413, { title: 'f' })).id;
  const put = (body) => srv.api('PUT', '/research/order', { book_id: 4412, ...body });
  assert.equal((await put({ moved_id: fremd, ids: [fremd] })).json.error_code, 'ORDER_MISMATCH');
  await put({ ranks: [{ id: fremd, sort_order: 7 }] });
  assert.equal((await ranksOf(4413)).get(fremd), 0, 'fremdes Buch bleibt unberührt');
  assert.equal((await put({ moved_id: a, ids: [a, a] })).json.error_code, 'ORDER_REQ');
  assert.equal((await put({ moved_id: a, ids: [p] })).json.error_code, 'ORDER_REQ');
  assert.equal((await put({ ranks: [{ id: a, sort_order: -1 }] })).json.error_code, 'ORDER_REQ');
  assert.equal((await put({ moved_id: a, ids: [a], status: 'quatsch' })).json.error_code, 'INVALID_STATUS');
  srv.user = 'fremd@test.dev';
  assert.equal((await put({ moved_id: a, ids: [a] })).status, 403);
});
