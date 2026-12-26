'use strict';
// Integration: Eingangspruefung und Randfaelle des Recherche-Boards.
//   - strikte Feldpruefung (INVALID_FIELD/INVALID_URL/INVALID_KIND) in POST/PATCH
//     und POST /capture, dort auch weitere Verweise (`urls`) und Idempotency-Key
//   - Prototyp-Schluessel als Verknuepfungs-Art → 400 bzw. ignoriert, nie 500
//   - PATCH ist eine Transaktion
//   - Volltextsuche gescheitert → 503 SEARCH_FAILED statt ungefilterter Liste
//   - Bulk add_tag respektiert MAX_TAGS (`skipped`)
//   - Medien: ACL vor dem Body-Parser, Art-Wechsel nur aus note/link
//   - Kapitel-Stelle = ganzer Teilbaum (itemIdsAtPlace, placePageIds)
//   - Welt-Uebersicht der Chats: nur aktive Figuren

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: 'autor@test.dev', mount: (app) => {
    app.use('/research', require('../../routes/research'));
    app.use('/capture', require('../../routes/capture'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error_code: err.status === 413 ? 'TOO_LARGE' : 'INTERNAL' }));
  } });
});
test.after(async () => { if (srv) await srv.close(); ctx.cleanup(); });
test.beforeEach(() => {
  srv.user = 'autor@test.dev';
  for (const t of ['research_item_tags', 'research_item_links', 'research_item_urls', 'research_items',
    'figures', 'pages', 'chapters', 'book_access', 'books']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
});

function addChapter(bookId, name, position, parent = null) {
  return db.prepare(
    'INSERT INTO chapters (book_id, chapter_name, position, parent_chapter_id, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(bookId, name, position, parent, NOW).lastInsertRowid;
}
function addPage(bookId, chapterId, name, position) {
  return db.prepare(
    'INSERT INTO pages (book_id, page_name, chapter_id, position, updated_at) VALUES (?, ?, ?, ?, ?)'
  ).run(bookId, name, chapterId, position, NOW).lastInsertRowid;
}
async function createItem(bookId, fields = {}) {
  const { status, json } = await srv.api('POST', '/research', { book_id: bookId, title: 'Notiz', ...fields });
  assert.equal(status, 200, JSON.stringify(json));
  return json;
}

// ── Strikte Feldpruefung ─────────────────────────────────────────────────────

test('POST: nicht-http- oder ueberlange URL → 400 INVALID_URL, nichts angelegt', async () => {
  seedBook({ id: 9101, now: NOW });
  let r = await srv.api('POST', '/research', { book_id: 9101, title: 'X', urls: ['javascript:alert(1)'] });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');
  r = await srv.api('POST', '/research', { book_id: 9101, title: 'X', urls: [`https://a.example/${'x'.repeat(2001)}`] });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_items').get().n, 0);
});

test('POST: Textfeld mit falschem Typ → 400 INVALID_FIELD mit Feldname; kind image wird note', async () => {
  seedBook({ id: 9102, now: NOW });
  const r = await srv.api('POST', '/research', { book_id: 9102, title: 'X', body: 42 });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error_code: 'INVALID_FIELD', params: { field: 'body' } });
  const item = await createItem(9102, { kind: 'image', title: null, body: 'Text' });
  assert.equal(item.kind, 'note');
});

test('PATCH: Typpruefung je Feld, ein Fehler schreibt auch die gueltigen nicht', async () => {
  seedBook({ id: 9103, now: NOW });
  const item = await createItem(9103, { title: 'Alt' });
  for (const [patch, field] of [[{ title: 7 }, 'title'], [{ source: {} }, 'source'], [{ pinned: 'ja' }, 'pinned'], [{ archived: 2 }, 'archived']]) {
    const r = await srv.api('PATCH', `/research/${item.id}`, patch);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.deepEqual(r.json, { error_code: 'INVALID_FIELD', params: { field } });
  }
  let r = await srv.api('PATCH', `/research/${item.id}`, { title: 'Neu', urls: ['ftp://a.example'] });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');
  assert.equal(db.prepare('SELECT title FROM research_items WHERE id = ?').get(item.id).title, 'Alt');
  // Schalter als Boolean oder 0/1; title null loescht.
  r = await srv.api('PATCH', `/research/${item.id}`, { pinned: true, archived: 0, title: null });
  assert.equal(r.status, 200);
  assert.equal(r.json.pinned, 1);
  assert.equal(r.json.title, null);
});

test('PATCH kind: image nicht setzbar, unveraendert mitgeschickte Upload-Art bleibt bearbeitbar', async () => {
  seedBook({ id: 9104, now: NOW });
  const item = await createItem(9104);
  let r = await srv.api('PATCH', `/research/${item.id}`, { kind: 'image' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_KIND');
  db.prepare("UPDATE research_items SET kind = 'document' WHERE id = ?").run(item.id);
  r = await srv.api('PATCH', `/research/${item.id}`, { kind: 'document', title: 'Bearbeitet' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.kind, 'document');
  assert.equal(r.json.title, 'Bearbeitet');
});

test('POST /capture: ueberlange URL → 400 INVALID_URL statt Kuerzen; Textfeld-Typ geprueft', async () => {
  seedBook({ id: 9105, now: NOW });
  let r = await srv.api('POST', '/capture', { book_id: 9105, url: `https://a.example/${'x'.repeat(2001)}` });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'INVALID_URL');
  r = await srv.api('POST', '/capture', { book_id: 9105, url: 'https://a.example/', title: ['x'] });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error_code: 'INVALID_FIELD', params: { field: 'title' } });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM research_items').get().n, 0);
});

// ── POST /capture: weitere Verweise + Idempotency-Key ────────────────────────

const itemCount = () => db.prepare('SELECT COUNT(*) n FROM research_items').get().n;
const PAGE = 'https://a.example/artikel';

test('POST /capture urls: url zuerst, normalisierte Dubletten einmal, Labels bleiben', async () => {
  seedBook({ id: 9120, now: NOW });
  const r = await srv.api('POST', '/capture', {
    book_id: 9120, url: PAGE, title: 'Artikel',
    urls: [
      { url: 'http://www.a.example/artikel/?utm_source=x', label: 'canonical' },
      { url: 'https://a.example/artikel.pdf', label: 'PDF' },
      { url: 'https://de.wikipedia.org/w/index.php?title=X&oldid=1', label: 'x'.repeat(400) },
      { url: 'https://de.wikipedia.org/w/index.php?oldid=1&title=X', label: 'nochmal' },
      { url: 'https://de.wikipedia.org/w/index.php?title=X&oldid=2' },
    ],
  });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.research_created, true);
  assert.equal(r.json.research_item.kind, 'link');
  assert.deepEqual(r.json.research_item.urls.map(u => [u.url, u.label]), [
    [PAGE, 'Artikel'],
    ['https://a.example/artikel.pdf', 'PDF'],
    ['https://de.wikipedia.org/w/index.php?title=X&oldid=1', 'x'.repeat(300)],
    ['https://de.wikipedia.org/w/index.php?title=X&oldid=2', ''],
  ]);
});

test('POST /capture urls: ohne url genuegt ein Verweis; Dublette liefert ein fehlendes Label nach', async () => {
  seedBook({ id: 9121, now: NOW });
  const only = await srv.api('POST', '/capture', { book_id: 9121, urls: [{ url: 'https://a.example/x.pdf', label: 'PDF' }] });
  assert.equal(only.status, 200, only.text);
  assert.equal(only.json.research_item.kind, 'link');
  const r = await srv.api('POST', '/capture', { book_id: 9121, url: PAGE, urls: [{ url: `${PAGE}/`, label: 'canonical' }] });
  assert.deepEqual(r.json.research_item.urls.map(u => [u.url, u.label]), [[PAGE, 'canonical']]);
});

test('POST /capture urls: hoechstens 20 inklusive url, Dubletten zaehlen nicht', async () => {
  seedBook({ id: 9122, now: NOW });
  const urls = [{ url: `${PAGE}/` }, ...Array.from({ length: 25 }, (_, i) => ({ url: `https://a.example/${i}` }))];
  const r = await srv.api('POST', '/capture', { book_id: 9122, url: PAGE, title: 'T', urls });
  assert.equal(r.status, 200, r.text);
  const got = r.json.research_item.urls.map(u => u.url);
  assert.equal(got.length, 20);
  assert.equal(got[0], PAGE);
  assert.equal(got[19], 'https://a.example/18');
});

test('POST /capture urls: unbrauchbarer Eintrag → 400, auch im Quellen-Modus, nichts angelegt', async () => {
  seedBook({ id: 9123, now: NOW });
  for (const bad of ['javascript:alert(1)', 'ftp://a.example/x', 'https://', `https://a.example/${'x'.repeat(2001)}`]) {
    for (const mode of ['research', 'source', 'both']) {
      const r = await srv.api('POST', '/capture', {
        book_id: 9123, mode, url: PAGE, title: 'T', urls: [{ url: 'https://a.example/ok' }, { url: bad }],
      });
      assert.equal(r.status, 400, `${mode} ${bad.slice(0, 30)}`);
      assert.deepEqual(r.json, { error_code: 'INVALID_URL', params: { max: 2000 } });
    }
  }
  const r = await srv.api('POST', '/capture', { book_id: 9123, title: 'T', urls: PAGE });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error_code: 'INVALID_FIELD', params: { field: 'urls' } });
  assert.equal(itemCount(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sources').get().n, 0);
});

test('POST /capture: Doppelklick-Schutz verschluckt keinen neuen Verweis', async () => {
  seedBook({ id: 9124, now: NOW });
  const base = { book_id: 9124, url: PAGE, title: 'T' };
  const pdf = { ...base, urls: [{ url: 'https://a.example/x.pdf', label: 'PDF' }] };
  const first = await srv.api('POST', '/capture', base);
  const second = await srv.api('POST', '/capture', pdf);
  assert.equal(second.json.research_created, true);
  assert.notEqual(second.json.research_item.id, first.json.research_item.id);
  const third = await srv.api('POST', '/capture', pdf);
  assert.equal(third.json.research_created, false);
  assert.equal(third.json.research_item.id, second.json.research_item.id);
});

test('POST /capture Idempotency-Key: Wiederholung nach Stunden → dieselbe Antwort, je Konto', async () => {
  require('../../lib/idempotency')._resetIdempotency();
  seedBook({ id: 9125, now: NOW });
  for (const u of ['autor@test.dev', 'zweit@test.dev']) {
    db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(u, NOW);
  }
  const body = { book_id: 9125, mode: 'both', url: PAGE, title: 'T', urls: [{ url: 'https://a.example/x.pdf' }] };
  const headers = { 'Idempotency-Key': 'auftrag-00000001' };
  const first = await srv.api('POST', '/capture', body, { headers });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.headers.get('idempotent-replayed'), null);
  // Ausserhalb des 10-Minuten-Fensters: nur noch der Schluessel schuetzt.
  db.prepare("UPDATE research_items SET created_at = '2026-01-01T00:00:00.000Z'").run();
  const again = await srv.api('POST', '/capture', body, { headers });
  assert.equal(again.status, 200);
  assert.equal(again.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(again.json, first.json);
  assert.equal(itemCount(), 1);
  // Anderer Schluessel, unbrauchbarer Schluessel und fremdes Konto legen neu an.
  const other = await srv.api('POST', '/capture', body, { headers: { 'Idempotency-Key': 'auftrag-00000002' } });
  assert.equal(other.json.research_created, true);
  assert.equal(other.headers.get('idempotent-replayed'), null);
  require('../../db/book-access').grantAccess(9125, 'zweit@test.dev', 'editor', 'autor@test.dev');
  const foreign = await srv.api('POST', '/capture', { ...body, title: 'Fremd' }, { headers, as: 'zweit@test.dev' });
  assert.equal(foreign.headers.get('idempotent-replayed'), null);
  assert.equal(foreign.json.research_item.title, 'Fremd');
});

test('POST /capture Idempotency-Key: ein 400 belegt den Schluessel nicht; parallel entsteht ein Fund', async () => {
  require('../../lib/idempotency')._resetIdempotency();
  seedBook({ id: 9126, now: NOW });
  const headers = { 'Idempotency-Key': 'auftrag-00000003' };
  const bad = await srv.api('POST', '/capture', { book_id: 9126, url: PAGE, urls: [{ url: 'ftp://x' }] }, { headers });
  assert.equal(bad.status, 400);
  const body = { book_id: 9126, url: PAGE, title: 'T' };
  const [a, b] = await Promise.all([1, 2].map(() => srv.api('POST', '/capture', body, { headers })));
  assert.deepEqual(a.json, b.json);
  assert.equal(a.json.research_created, true);
  assert.deepEqual([a, b].filter(r => r.headers.get('idempotent-replayed') === 'true').length, 1);
  assert.equal(itemCount(), 1);
});

// ── Prototyp-Schluessel ──────────────────────────────────────────────────────

test('Prototyp-Schluessel als Verknuepfungs-Art: 400 bzw. ignoriert, nie 500', async () => {
  seedBook({ id: 9106, now: NOW });
  const item = await createItem(9106);
  for (const q of ['linked=constructor:1', 'linked=__proto__:1', 'sort=link:constructor', 'sort=link:toString', 'sort=constructor']) {
    const r = await srv.api('GET', `/research?book_id=9106&${q}`);
    assert.equal(r.status, 200, q);
    assert.equal(r.json.length, 1, q);
  }
  for (const kind of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    let r = await srv.api('POST', `/research/${item.id}/links`, { target_kind: kind, target_id: 1 });
    assert.equal(r.status, 400, kind);
    assert.equal(r.json.error_code, 'INVALID_TARGET');
    r = await srv.api('POST', '/research/bulk', { book_id: 9106, ids: [item.id], action: 'link', target_kind: kind, target_id: 1 });
    assert.equal(r.status, 400, kind);
    assert.equal(r.json.error_code, 'INVALID_TARGET');
  }
  const { addItemLink } = require('../../db/research-items');
  assert.equal(addItemLink(item.id, 9106, 'constructor', 1), 'INVALID_TARGET');
});

// ── PATCH als Transaktion ────────────────────────────────────────────────────

test('PATCH: scheitert ein Teilschritt, bleibt das ganze Fundstueck unveraendert', async () => {
  seedBook({ id: 9107, now: NOW });
  const item = await createItem(9107, { title: 'Alt', urls: ['https://alt.example'] });
  db.exec(`CREATE TEMP TRIGGER research_tag_boom BEFORE INSERT ON research_item_tags
           BEGIN SELECT RAISE(ABORT, 'boom'); END`);
  try {
    const r = await srv.api('PATCH', `/research/${item.id}`, { title: 'Neu', urls: ['https://neu.example'], status: 'in_arbeit', tags: ['x'] });
    assert.equal(r.status, 500);
  } finally {
    db.exec('DROP TRIGGER IF EXISTS research_tag_boom');
  }
  const row = db.prepare('SELECT title, status FROM research_items WHERE id = ?').get(item.id);
  assert.deepEqual({ ...row }, { title: 'Alt', status: 'offen' });
  assert.deepEqual(db.prepare('SELECT url FROM research_item_urls WHERE item_id = ?').all(item.id).map(r => r.url), ['https://alt.example']);
});

// ── Volltextsuche gescheitert ────────────────────────────────────────────────

test('GET ?q=: Suchfehler → 503 SEARCH_FAILED statt ungefilterter Liste', async () => {
  seedBook({ id: 9108, now: NOW });
  await createItem(9108);
  const search = require('../../lib/search');
  const orig = search.query;
  search.query = () => { throw new Error('fts kaputt'); };
  try {
    const r = await srv.api('GET', '/research?book_id=9108&q=irgendwas');
    assert.equal(r.status, 503);
    assert.equal(r.json.error_code, 'SEARCH_FAILED');
  } finally {
    search.query = orig;
  }
});

// ── Bulk add_tag ─────────────────────────────────────────────────────────────

test('POST /bulk add_tag: Fundstueck am Tag-Deckel wird uebersprungen und gemeldet', async () => {
  seedBook({ id: 9109, now: NOW });
  const { MAX_TAGS } = require('../../lib/research-validate');
  const full = await createItem(9109, { tags: Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`) });
  const has = await createItem(9109, { tags: ['Rom'] });
  const free = await createItem(9109);
  const r = await srv.api('POST', '/research/bulk', { book_id: 9109, ids: [full.id, has.id, free.id], action: 'add_tag', tag: 'rom' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, count: 2, skipped: 1 });
  const n = (id) => db.prepare('SELECT COUNT(*) n FROM research_item_tags WHERE item_id = ?').get(id).n;
  assert.equal(n(full.id), MAX_TAGS);
  assert.equal(n(has.id), 1, 'schon vorhanden (andere Schreibweise) → kein zweiter Tag');
  assert.equal(n(free.id), 1);
});

// ── Medien ───────────────────────────────────────────────────────────────────

async function pngBuffer() {
  const sharp = require('sharp');
  return sharp({ create: { width: 4, height: 4, channels: 3, background: '#c33' } }).png().toBuffer();
}

test('Bild-Upload: ACL vor dem Body-Parser — Unberechtigter bekommt 403, nicht 413', async () => {
  seedBook({ id: 9110, now: NOW });
  const item = await createItem(9110);
  srv.user = 'eindringling@test.dev';
  const big = Buffer.alloc(13 * 1024 * 1024, 1);
  let r = await srv.api('POST', `/research/${item.id}/image`, big, { headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.status, 403);
  r = await srv.api('POST', `/research/${item.id}/doc?name=a.pdf`, big, { headers: { 'Content-Type': 'application/pdf' } });
  assert.equal(r.status, 403);
});

test('Audio-Upload: ACL vor dem Body-Parser — angekuendigte Ueberlaenge ergibt fuer Unberechtigte 403, nicht 413', async () => {
  seedBook({ id: 9112, now: NOW });
  const item = await createItem(9112);
  srv.user = 'eindringling@test.dev';
  // Content-Length ueber dem Audio-Deckel (200 MB): ein Body-Parser VOR der ACL
  // lehnt schon am Header mit 413 ab; die ACL davor antwortet 403, ohne zu lesen.
  const http = require('node:http');
  const status = await new Promise((resolve, reject) => {
    const u = new URL(`${srv.baseUrl}/research/${item.id}/audio`);
    const req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(300 * 1024 * 1024) } }, (res) => {
      res.resume(); resolve(res.statusCode); req.destroy();
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
    // Ein Parser vor der ACL wartet auf die angekuendigten Bytes — ohne Deckel
    // hinge der Test, statt rot zu werden.
    req.setTimeout(3000, () => { resolve('timeout'); req.destroy(); });
    req.write(Buffer.alloc(1024));
  });
  assert.equal(status, 403);
});

test('Bild-Upload/-Loeschen: Art wechselt nur aus note/link, Dokument rueckt nach', async () => {
  seedBook({ id: 9111, now: NOW });
  const png = await pngBuffer();
  const note = await createItem(9111);
  const quote = await createItem(9111, { kind: 'quote' });

  let r = await srv.api('POST', `/research/${note.id}/image`, png, { headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.kind, 'image');
  r = await srv.api('POST', `/research/${quote.id}/image`, png, { headers: { 'Content-Type': 'image/png' } });
  assert.equal(r.json.kind, 'quote', 'Zitat bleibt Zitat');

  // Bild weg, Dokument haengt an → document; ohne Dokument → note.
  db.prepare("UPDATE research_items SET doc = x'25504446', doc_mime = 'application/pdf' WHERE id = ?").run(note.id);
  r = await srv.api('DELETE', `/research/${note.id}/image`);
  assert.equal(r.json.kind, 'document');
  r = await srv.api('DELETE', `/research/${note.id}/doc`);
  assert.equal(r.json.kind, 'note');
  r = await srv.api('DELETE', `/research/${quote.id}/image`);
  assert.equal(r.json.kind, 'quote');
});

// ── Kapitel-Stelle = Teilbaum ────────────────────────────────────────────────

test('itemIdsAtPlace + placePageIds: ein Kapitel umfasst seine Unterkapitel', async () => {
  seedBook({ id: 9112, now: NOW });
  const teil = addChapter(9112, 'Erster Teil', 0);
  const unter = addChapter(9112, 'Unterkapitel', 1, teil);
  const andere = addChapter(9112, 'Zweiter Teil', 1);
  const pTeil = addPage(9112, teil, 'Vorwort', 0);
  const pUnter1 = addPage(9112, unter, 'Szene 1', 0);
  const pUnter2 = addPage(9112, unter, 'Szene 2', 1);
  const pAndere = addPage(9112, andere, 'Anderswo', 0);

  const atUnterPage = await createItem(9112, { title: 'an Szene 2' });
  const atUnterChapter = await createItem(9112, { title: 'am Unterkapitel' });
  const atTeil = await createItem(9112, { title: 'am Teil' });
  const elsewhere = await createItem(9112, { title: 'anderswo' });
  const link = (id, kind, tid) => srv.api('POST', `/research/${id}/links`, { target_kind: kind, target_id: tid });
  await link(atUnterPage.id, 'page', pUnter2);
  await link(atUnterChapter.id, 'chapter', unter);
  await link(atTeil.id, 'chapter', teil);
  await link(elsewhere.id, 'page', pAndere);

  const { itemIdsAtPlace } = require('../../db/research-items');
  assert.deepEqual(itemIdsAtPlace(9112, { chapterId: teil }).sort(),
    [atUnterPage.id, atUnterChapter.id, atTeil.id].sort());
  assert.deepEqual(itemIdsAtPlace(9112, { chapterId: unter }).sort(), [atUnterPage.id, atUnterChapter.id].sort());

  const { placePageIds } = require('../../db/research-findings');
  // Lesereihenfolge: eigener Abschnitt des Teils vor denen des Unterkapitels.
  assert.deepEqual(placePageIds(atTeil.id), [pTeil, pUnter1, pUnter2]);
  assert.deepEqual(placePageIds(atTeil.id, { maxPerChapter: 2 }), [pTeil, pUnter1]);
});

// ── Welt-Uebersicht ──────────────────────────────────────────────────────────

test('Welt-Entitaeten: Chat-Liste nur aktive Figuren mit fig_id, Link-Picker alle mit PK', () => {
  seedBook({ id: 9113, now: NOW });
  const ins = db.prepare(
    `INSERT INTO figures (book_id, user_email, fig_id, name, sort_order, stale, updated_at) VALUES (9113, 'autor@test.dev', ?, ?, ?, ?, ?)`
  );
  const aktiv = ins.run('f1', 'Anna', 0, 0, NOW).lastInsertRowid;
  const alt = ins.run('f2', 'Berta', 1, 1, NOW).lastInsertRowid;
  const { listBookEntityRows } = require('../../db/book-chat/research');
  assert.deepEqual(listBookEntityRows('figur', 9113, 'autor@test.dev').map(r => [r.id, r.label]), [['f1', 'Anna']]);
  const { listEntityLinkTargets } = require('../../db/research-items');
  assert.deepEqual(listEntityLinkTargets(9113, 'autor@test.dev').figure.map(r => r.id), [aktiv, alt]);
});
