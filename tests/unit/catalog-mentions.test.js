'use strict';
// Abschnitte, in denen ein Schauplatz, Song oder eine Figur genannt wird
// (lib/catalog-mentions.js, db/catalog-mentions.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('catalog-mentions');
require('../../db/migrations');
const { db } = require('../../db/connection');
const { buildMentionIndex, countMentions, refreshCatalogMentions } = require('../../lib/catalog-mentions');
const { listMentionPages } = require('../../db/catalog-mentions');

const ort = (id, name, user = null) => ({ kind: 'location', id, user, names: [name] });
const song = (id, name) => ({ kind: 'song', id, user: null, names: [name] });
const zaehle = async (text, ...es) => Object.fromEntries(
  (await countMentions(text, buildMentionIndex(es))).map(m => [m.id, m.count]));

test('ganzer Name, nie ein Teil; der längste gewinnt', async () => {
  assert.deepEqual(await zaehle('Im Café am See. Ein Café.', ort(1, 'Café am See'), ort(2, 'Café')), { 1: 1, 2: 1 });
  assert.deepEqual(await zaehle('Das Seeufer.', ort(1, 'See')), {});
});
test('Genitiv zählt, Kleinschreibung nicht', async () => {
  assert.deepEqual(await zaehle('Zürichs Gassen, in Zürich.', ort(1, 'Zürich')), { 1: 2 });
  assert.deepEqual(await zaehle('die alte post kam an', ort(1, 'Alte Post')), {});
});
test('Songtitel nur in genauer Schreibung, auch in Anführungszeichen', async () => {
  assert.deepEqual(await zaehle('Sie hörte «Heroes». Die heroes.', song(1, '«Heroes»')), { 1: 1 });
});
test('gleichnamige Einträge zählen beide, Konten getrennt', async () => {
  assert.deepEqual(await zaehle('Die Küche.', ort(1, 'Küche'), ort(2, 'Küche'), ort(3, 'Küche', 'b@x.ch')), { 1: 1, 2: 1, 3: 1 });
});
test('grosser Abschnitt hält den Prozess nicht auf', async () => {
  const orte = Array.from({ length: 700 }, (_, i) => ort(i + 1, `Haus ${i}`));
  const index = buildMentionIndex(orte);
  const text = 'Haus 3 stand im Wald und Haus im Haus. '.repeat(40000);
  let last = performance.now(), max = 0, on = true;
  const tick = () => { const n = performance.now(); max = Math.max(max, n - last); last = n; if (on) setImmediate(tick); };
  setImmediate(tick);
  const r = await countMentions(text, index);
  on = false;
  assert.equal(r.find(m => m.id === 4).count, 40000);
  assert.ok(max < 250, `längste Pause ${Math.round(max)} ms`);
});
test('Neuaufbau aus dem Volltext, Lesepfad je Konto', async () => {
  const now = new Date().toISOString(), A = 'a@x.ch';
  db.prepare('INSERT INTO app_users (email, display_name) VALUES (?, ?)').run(A, A);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (7, ?, ?, ?, ?)').run('B', now, now, A);
  const page = db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (?, 7, ?, ?, ?)');
  page.run(71, 'eins', `<p>${'Wort '.repeat(400)}Bern.</p>`, now);
  page.run(72, 'zwei', '<p>Bern und Bern.</p>', now);
  db.prepare('INSERT INTO locations (book_id, loc_id, name, user_email, updated_at) VALUES (7, ?, ?, ?, ?)')
    .run('ort_1', 'Bern', A, now);
  await refreshCatalogMentions(7);
  assert.deepEqual(listMentionPages('location', 7, A).get('ort_1'), [{ page_id: 71, count: 1 }, { page_id: 72, count: 2 }]);
  assert.equal(listMentionPages('location', 7, 'b@x.ch').size, 0);
});
test('Neuaufbau: Abschnitt nach dem Laden geändert → gezählt wird der neue Text', async () => {
  const contentStore = require('../../lib/content-store');
  const now = new Date().toISOString(), later = new Date(Date.now() + 60000).toISOString();
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (8, ?, ?, ?)').run('B', now, now);
  db.prepare('INSERT INTO pages (page_id, book_id, page_name, body_html, updated_at) VALUES (81, 8, ?, ?, ?)').run('eins', '<p>Bern und Bern.</p>', now);
  db.prepare('INSERT INTO locations (book_id, loc_id, name, updated_at) VALUES (8, ?, ?, ?)').run('ort_1', 'Bern', now);
  const real = contentStore.loadPagesBatch;
  contentStore.loadPagesBatch = async (...args) => {
    contentStore.loadPagesBatch = real;
    const out = await real.apply(contentStore, args);
    db.prepare('UPDATE pages SET body_html = ?, updated_at = ?, local_updated_at = ? WHERE page_id = 81').run('<p>Bern.</p>', later, later);
    return out;
  };
  try { await refreshCatalogMentions(8); } finally { contentStore.loadPagesBatch = real; }
  assert.deepEqual(listMentionPages('location', 8, null).get('ort_1'), [{ page_id: 81, count: 1 }]);
});

test('ß und ss sind dieselbe Schreibung', async () => {
  assert.deepEqual(await zaehle('An der Bahnhofstrasse. Die Bahnhofstraße.', ort(1, 'Bahnhofstraße')), { 1: 2 });
  assert.deepEqual(await zaehle('Im Schloß, im Schloss.', ort(1, 'Schloss')), { 1: 2 });
  assert.deepEqual(await zaehle('Er sang «Weisse Rosen».', song(1, 'Weiße Rosen')), { 1: 1 });
});
