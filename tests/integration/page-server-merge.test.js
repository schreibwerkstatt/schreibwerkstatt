'use strict';
// Block-Merge auf dem Server beim Stale-Write: `PUT /content/pages/:id` mit
// `base_html` (Client-Vertrag: contract/README.md). Ein nativer Client schickt
// die Basis mit, auf der er schrieb; der Server mergt mit derselben Engine wie
// Notebook/Bucheditor/Mac (public/js/editor/shared/block-merge.js).
//
//   - kollisionsfrei → 200, geschrieben, `merged: true`, beide Änderungen drin
//   - echte Block-Kollision → 409 PAGE_CONFLICT + `merge_conflicts: [bid]`, nichts geschrieben
//   - ohne `base_html` → 409 wie bisher, kein `merge_conflicts`
//   - verschachtelte Blöcke gleichen Tags (Liste in Liste) mergen als EIN Block
//   - geklonte `data-bid` (Enter im Client) → alle Absätze bleiben
//   - der gemergte Write merkt sich die Save-Kennung nur für den Replay: eine
//     Wiederholung schreibt nichts, ein Nachfolger mergt erneut (nie «eigen»)

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;
let pageId;

const ME = 'autorin@test.dev';
const BOOK = 9501;
const T0 = '2026-01-01T00:00:00.000Z';
const DEVICE = '0b5c3a1e-6a2f-4c1d-9e1a-5d2c7b9f0a11';

const BASE = '<p data-bid="b0000000000000b1">Eins.</p>'
  + '<ul data-bid="b0000000000000b2"><li>a<ul><li>a1</li></ul></li><li>b</li></ul>'
  + '<p data-bid="b0000000000000b3">Drei.</p>';

// Fremder Write (Browser) zwischen Basis und Push des Clients.
async function foreignWrite(html) {
  const cur = await srv.api('GET', `/content/pages/${pageId}`);
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html, expected_updated_at: cur.json.updated_at });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  // Nativer Client: Session aus dem Device-Token.
  srv = await startApp({ user: ME, sessionExtra: { via: 'device_token' }, mount: (app) => {
    app.use('/content', require('../../routes/content'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  for (const t of ['page_revisions', 'book_access', 'book_order']) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  db.prepare('INSERT OR IGNORE INTO app_users (email, created_at) VALUES (?, ?)').run(ME, T0);
  ({ pageId } = seedBook({ id: BOOK, name: 'Roman', user: ME, role: 'owner',
    chapterName: 'Kapitel', page: BASE, pageName: 'Abschnitt', now: T0 }));
});

test('kollisionsfrei: Server mergt, schreibt und meldet merged', async () => {
  await foreignWrite(BASE.replace('Eins.', 'Eins, im Browser geändert.'));
  const local = BASE.replace('Drei.', 'Drei, am Handy geändert.');
  const saveId = '6f1c2b8e-2d4a-4b7e-8f3a-1c2d3e4f5a6b';
  const r = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: local, base_html: BASE, expected_updated_at: T0, device_id: DEVICE, save_id: saveId,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.merged, true);
  assert.match(r.json.html, /Eins, im Browser geändert\./);
  assert.match(r.json.html, /Drei, am Handy geändert\./);
  // Nach aussen trägt der gemergte Stand keine eigene Save-Kennung — sonst
  // nähme ein Client ihn als «eigenen Vorgänger» (routes/content/pages.js#_mergeStaleWrite).
  assert.equal(r.json.last_save_id, null);
  const revs = () => db.prepare('SELECT COUNT(*) AS n FROM page_revisions WHERE page_id = ?').get(pageId).n;
  const revsAfterMerge = revs();

  // Antwort verloren, Client wiederholt denselben Push → Replay: nichts
  // geschrieben, gleicher Stand, wieder `merged`.
  const again = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: local, base_html: BASE, expected_updated_at: T0, device_id: DEVICE, save_id: saveId,
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.merged, true);
  assert.equal(again.json.save_match, 'replay');
  assert.equal(again.json.updated_at, r.json.updated_at, 'kein zweiter Write');
  assert.equal(again.json.html, r.json.html);
  assert.equal(revs(), revsAfterMerge, 'keine zweite Revision');
  assert.equal(again.json.last_save_id, null);
});

test('Replay eines gemergten Pushs auch ohne base_html in der Wiederholung', async () => {
  await foreignWrite(BASE.replace('Eins.', 'Eins, Browser.'));
  const saveId = '7f1c2b8e-2d4a-4b7e-8f3a-1c2d3e4f5a6b';
  const local = BASE.replace('Drei.', 'Drei, Handy.');
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html: local, base_html: BASE, expected_updated_at: T0, save_id: saveId });
  assert.equal(r.json.merged, true);
  // Gross geschriebene Kennung (Swift) zählt gleich.
  const again = await srv.api('PUT', `/content/pages/${pageId}`, { html: local, expected_updated_at: T0, save_id: saveId.toUpperCase() });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.equal(again.json.save_match, 'replay');
  assert.equal(again.json.merged, true);
  assert.match(again.json.html, /Eins, Browser\./);
});

test('Client kann merged_save_id nicht selbst setzen', async () => {
  const cur = await srv.api('GET', `/content/pages/${pageId}`);
  const sid = '8f1c2b8e-2d4a-4b7e-8f3a-1c2d3e4f5a6b';
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html: BASE.replace('Eins.', 'X.'), expected_updated_at: cur.json.updated_at, merged_save_id: sid });
  assert.equal(r.status, 200);
  assert.equal(db.prepare('SELECT last_save_id FROM pages WHERE page_id = ?').get(pageId).last_save_id, null);
});

test('Nachfolger nach verlorener Merge-Antwort überschreibt die fremden Blöcke nicht', async () => {
  await foreignWrite(BASE.replace('Eins.', 'Eins vom Browser.'));
  const first = '9a1c2b8e-2d4a-4b7e-8f3a-1c2d3e4f5a01';
  const local1 = BASE.replace('Drei.', 'Drei, Handy 1.');
  const r1 = await srv.api('PUT', `/content/pages/${pageId}`, { html: local1, base_html: BASE, expected_updated_at: T0, save_id: first });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.merged, true);
  // Antwort ging verloren: der Client kennt den gemergten Stand nicht. Sein
  // Nachfolger baut auf dem auf, was er zuletzt geschickt hat (Basis = local1),
  // Stempel noch T0, `first` als eigener Vorgänger.
  const r2 = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: BASE.replace('Drei.', 'Drei, Handy 2.'), base_html: local1, expected_updated_at: T0,
    save_id: '9a1c2b8e-2d4a-4b7e-8f3a-1c2d3e4f5a02', own_save_ids: [first],
  });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.notEqual(r2.json.save_match, 'own');
  assert.match(r2.json.html, /Eins vom Browser\./);
  assert.match(r2.json.html, /Drei, Handy 2\./);
});

test('Block-Kollision: 409 mit merge_conflicts, nichts geschrieben', async () => {
  const foreign = await foreignWrite(BASE.replace('Drei.', 'Drei aus dem Browser.'));
  const r = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: BASE.replace('Drei.', 'Drei vom Handy.'), base_html: BASE, expected_updated_at: T0, device_id: DEVICE,
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'PAGE_CONFLICT');
  assert.deepEqual(r.json.merge_conflicts, ['b0000000000000b3']);
  assert.equal(r.json.server_updated_at, foreign.updated_at);
  const cur = await srv.api('GET', `/content/pages/${pageId}`);
  assert.match(cur.json.html, /Drei aus dem Browser\./);
});

test('geklonte data-bid nach Enter: kein Absatz geht verloren', async () => {
  await foreignWrite(BASE.replace('Drei.', 'Drei, im Browser geändert.'));
  const clone = (t) => `<p data-bid="b0000000000000b1">${t}</p>`;
  const local = BASE.replace(clone('Eins.'), clone('Eins.') + clone('Neu 1.') + clone('Neu 2.'));
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html: local, base_html: BASE, expected_updated_at: T0 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.merged, true);
  assert.match(r.json.html, /Eins\..*Neu 1\..*Neu 2\..*Drei, im Browser geändert\./s);
  // Nächster Push auf der gesendeten Basis (Android nach `merged`): die Dubletten
  // darin treffen die inzwischen vergebenen Server-IDs.
  const r2 = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: local.replace('Neu 2.', 'Neu 2, weiter.'), base_html: local, expected_updated_at: T0,
  });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  const noBid = (h) => h.replace(/ data-bid="[^"]*"/g, '');
  assert.equal(noBid(r2.json.html), noBid(r.json.html).replace('Neu 2.', 'Neu 2, weiter.'));
});

test('ohne base_html bleibt der 409 wie bisher', async () => {
  await foreignWrite(BASE.replace('Eins.', 'Eins neu.'));
  const r = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: BASE.replace('Drei.', 'Drei neu.'), expected_updated_at: T0, device_id: DEVICE,
  });
  assert.equal(r.status, 409);
  assert.equal(r.json.merge_conflicts, undefined);
});

// Nutzungs-Event `save.conflict` (docs/usage-events.md#reibung): stiller Merge
// und abgewiesener Write zählen je einmal, mit Schreibweg und «eigener Stand».
test('Konflikte landen als save.conflict in usage_events', async () => {
  db.prepare('DELETE FROM usage_events').run();
  const conflicts = () => db.prepare(`SELECT meta_json FROM usage_events WHERE event = 'save.conflict' ORDER BY rowid`)
    .all().map(r => JSON.parse(r.meta_json));
  await foreignWrite(BASE.replace('Eins.', 'Eins neu.'));
  const merged = await srv.api('PUT', `/content/pages/${pageId}`, {
    html: BASE.replace('Drei.', 'Drei neu.'), base_html: BASE, expected_updated_at: T0, source: 'focus',
  });
  assert.equal(merged.status, 200);
  const rejected = await srv.api('PUT', `/content/pages/${pageId}`, { html: BASE, expected_updated_at: T0, source: 'main' });
  assert.equal(rejected.status, 409);
  assert.deepEqual(conflicts(), [
    { outcome: 'merged', source: 'focus' },
    { outcome: 'rejected', self: 'yes', source: 'main' },
  ]);
});

test('verschachtelte Liste ist ein Block: Änderung im Unterpunkt mergt gegen Änderung daneben', async () => {
  await foreignWrite(BASE.replace('Eins.', 'Eins (Browser).'));
  const local = BASE.replace('<li>a1</li>', '<li>a1, ergänzt</li>');
  const r = await srv.api('PUT', `/content/pages/${pageId}`, { html: local, base_html: BASE, expected_updated_at: T0 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.html, /Eins \(Browser\)\./);
  assert.match(r.json.html, /<li>a1, ergänzt<\/li>/);
  // Liste genau einmal, nicht in Teile zerrissen.
  assert.equal((r.json.html.match(/data-bid="b0000000000000b2"/g) || []).length, 1);
});

// Der SW meldet einen abweichenden Abschnitt an die Tabs (public/sw.js#
// CONTENT_NOTIFY_REGEX) und entscheidet das per ETag. Ohne Speicher-Erlaubnis
// samt ETag bliebe ihm nur der Textvergleich über den ganzen Body — und
// `no-cache` schaltete den Pfad auf Netz-zuerst (kein Sofort-Render, kein Offline).
test('GET Abschnitt antwortet konditional (ETag + must-revalidate, nicht no-cache)', async () => {
  const res = await srv.api('GET', `/content/pages/${pageId}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, max-age=0, must-revalidate');
  const etag = res.headers.get('etag');
  assert.ok(etag, 'ETag fehlt');
  // http.get statt fetch: undici setzt bei eigenem If-None-Match selbst
  // `Cache-Control: no-cache`, und dann antwortet Express zu Recht ohne 304.
  const status = await new Promise((resolve, reject) => {
    require('node:http').get(`${srv.baseUrl}/content/pages/${pageId}`, { headers: { 'If-None-Match': etag } }, (r) => {
      r.resume(); resolve(r.statusCode);
    }).on('error', reject);
  });
  assert.equal(status, 304);
});
