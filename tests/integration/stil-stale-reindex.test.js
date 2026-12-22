'use strict';
// Stand der Stil-Werte gegen echte SQLite: lib/page-style-index.js +
// db/style-stats.js + lib/stil-heatmap.js. Saves schreiben nur den Umfang; die
// Stil-Spalten rechnet der Stil-Index. Geprueft wird, dass die Stil-Karte einen
// seit der Berechnung gespeicherten Abschnitt als veraltet erkennt, dass das
// gezielte Nachrechnen genau ihn rechnet und dass der «Stand» die Berechnung
// zeigt, nicht den Save.

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'integration-test-secret';

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

const USER = 'stil-stale@test.local';
let ctx, db, contentStore, syncBook, styleIndex, styleStats, buildStilHeatmap, METRICS_VERSION;

test.before(() => {
  ctx = bootstrap();
  db = require('../../db/connection').db;
  contentStore = require('../../lib/content-store');
  ({ syncBook } = require('../../routes/sync'));
  styleIndex = require('../../lib/page-style-index');
  styleStats = require('../../db/style-stats');
  ({ buildStilHeatmap } = require('../../lib/stil-heatmap'));
  ({ METRICS_VERSION } = require('../../lib/page-index'));
});
test.after(() => { ctx.cleanup(); });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const heatmap = (bookId) => buildStilHeatmap({
  rows: styleStats.loadStyleRows(bookId),
  chapters: styleStats.loadChapterList(bookId),
  metricsVersion: METRICS_VERSION,
});

async function seedBook(name) {
  const book = await contentStore.createBook({ name }, { session: { user: { email: USER } } });
  const ch = await contentStore.createChapter({ book_id: book.id, name: 'K1' }, null);
  const a = await contentStore.createPage({ book_id: book.id, chapter_id: ch.id, name: 'A', html: '<p>Der Hund lief schnell nach Hause.</p>' }, null);
  const b = await contentStore.createPage({ book_id: book.id, chapter_id: ch.id, name: 'B', html: '<p>Die Katze schlief ruhig.</p>' }, null);
  return { bookId: book.id, chapterId: ch.id, a: a.id, b: b.id };
}

test('Voll-Sync stempelt jeden Abschnitt: danach ist nichts veraltet', async () => {
  const { bookId } = await seedBook('stil-stamp');
  await syncBook(bookId, null);
  assert.deepEqual(styleIndex.stalePageIds(bookId), []);
  const r = heatmap(bookId);
  assert.equal(r.needsSync, false);
  assert.ok(r.lastUpdated, 'Stand der Berechnung gesetzt');
});

test('Save nach dem Sync: Abschnitt veraltet, Nachrechnen rechnet genau ihn', async () => {
  const { bookId, a, b } = await seedBook('stil-edit');
  await syncBook(bookId, null);
  const before = heatmap(bookId).lastUpdated;
  await sleep(5);
  await contentStore.savePage(a, { html: '<p>Eigentlich lief der Hund halt eigentlich ziemlich schnell.</p>' }, null);
  // Der Frontend-Batch nach dem Save schreibt Umfang + cached_at, nicht die Stil-Spalten.
  db.prepare('UPDATE page_stats SET words = 9, cached_at = ? WHERE page_id = ?').run(new Date().toISOString(), a);

  assert.deepEqual(styleIndex.stalePageIds(bookId), [a]);
  const stale = heatmap(bookId);
  assert.equal(stale.needsSync, true);
  assert.equal(stale.stalePages, 1);
  assert.equal(stale.lastUpdated, before, 'ein Save verschiebt den Stand nicht');

  const fillerBefore = db.prepare('SELECT filler_count FROM page_stats WHERE page_id = ?').get(a).filler_count;
  const res = await styleIndex.reindexStaleStyle(bookId);
  assert.equal(res.computed, 1);
  const after = db.prepare('SELECT filler_count, metrics_at FROM page_stats WHERE page_id = ?').get(a);
  assert.ok(after.filler_count > fillerBefore, 'Füllwörter des neuen Texts gezählt');
  assert.ok(after.metrics_at > before, 'Stand der Berechnung vorgerückt');
  assert.deepEqual(styleIndex.stalePageIds(bookId), []);
  assert.equal(heatmap(bookId).needsSync, false);
  // Der unveränderte Abschnitt wurde nicht angefasst.
  assert.equal(db.prepare('SELECT metrics_at FROM page_stats WHERE page_id = ?').get(b).metrics_at, before);
});

test('Neuer Abschnitt ohne page_stats-Zeile: Nachrechnen legt sie samt Umfang an', async () => {
  const { bookId, chapterId } = await seedBook('stil-new');
  await syncBook(bookId, null);
  const c = await contentStore.createPage({ book_id: bookId, chapter_id: chapterId, name: 'C', html: '<p>Ein ganz neuer Satz steht hier.</p>' }, null);
  assert.deepEqual(styleIndex.stalePageIds(bookId), [c.id]);
  await styleIndex.reindexStaleStyle(bookId);
  const row = db.prepare('SELECT words, metrics_version, metrics_src FROM page_stats WHERE page_id = ?').get(c.id);
  assert.equal(row.words, 6);
  assert.equal(row.metrics_version, METRICS_VERSION);
  assert.ok(row.metrics_src);
  assert.deepEqual(styleIndex.stalePageIds(bookId), []);
});

test('Drilldown eines Oberkapitels liest die Abschnitte seines Teilbaums', async () => {
  const book = await contentStore.createBook({ name: 'stil-tree' }, { session: { user: { email: USER } } });
  const teil = await contentStore.createChapter({ book_id: book.id, name: 'Teil' }, null);
  const sub = await contentStore.createChapter({ book_id: book.id, name: 'Sub', parent_chapter_id: teil.id }, null);
  const p = await contentStore.createPage({ book_id: book.id, chapter_id: sub.id, name: 'S', html: '<p>Eigentlich ja.</p>' }, null);
  await syncBook(book.id, null);
  const { getDescendantChapterIds } = require('../../db/book-order');
  const rows = styleStats.loadStyleSamples(book.id, getDescendantChapterIds(teil.id, { includeSelf: true }));
  assert.deepEqual(rows.map(r => r.page_id), [p.id]);
  const tree = heatmap(book.id).tree;
  assert.deepEqual(tree.map(t => [t.name, t.depth, t.has_children]), [['Teil', 1, true], ['Sub', 2, false]]);
});
