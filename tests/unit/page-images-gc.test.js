'use strict';
// Manuskript-Bilder: Nachtlauf gegen verwaiste Zeilen (db/page-images-gc.js,
// über lib/cache-cleanup.js) und Kopie für einen fremden Abschnitt
// (db/page-images.js#copyPageImage, Route POST /content/pages/:id/images/adopt).
//
// Lauf: `node --test tests/unit/page-images-gc.test.js`
const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('page-images-gc');
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-1234567890abcdef';

const schema = require('../../db/schema');
const contentStore = require('../../lib/content-store');
const { db } = require('../../db/connection');
const { insertPageImage, getPageImage, copyPageImage } = require('../../db/page-images');
const { pruneOrphanPageImages, GRACE_DAYS } = require('../../db/page-images-gc');
const { runCacheCleanup } = require('../../lib/cache-cleanup');

const BOOK = 9191;
async function page(name) {
  schema.upsertBookByName(BOOK, 'GC-Buch');
  return contentStore.createPage({ book_id: BOOK, name, html: '<p>x</p>' }, null);
}
const img = (pageId) => insertPageImage({ pageId, mime: 'image/png', width: 1, height: 1, image: Buffer.from([1]) });
const age = (id, days) => db.prepare('UPDATE page_images SET created_at = ? WHERE id = ?')
  .run(new Date(Date.now() - days * 86400000).toISOString(), id);
const setBody = (pageId, html) => db.prepare('UPDATE pages SET body_html = ? WHERE page_id = ?').run(html, pageId);
const exists = (id) => !!db.prepare('SELECT 1 FROM page_images WHERE id = ?').get(id);

test('Nachtlauf: alte verwaiste Bilder fallen, referenzierte und junge bleiben', async () => {
  const p = await page('A');
  const other = await page('B');
  const inText = img(p.id);
  const inOtherText = img(p.id);      // kopiert, aber noch nicht übernommen
  const inRevision = img(p.id);
  const inSnapshot = img(p.id);
  const featured = img(p.id);
  const orphanOld = img(p.id);
  const orphanYoung = img(p.id);
  for (const id of [inText, inOtherText, inRevision, inSnapshot, featured, orphanOld]) age(id, GRACE_DAYS + 5);
  age(orphanYoung, GRACE_DAYS - 5);

  setBody(p.id, `<figure><img src="/content/page-image/${inText}"></figure>`);
  setBody(other.id, `<p><img src="/content/page-image/${inOtherText}"></p>`);
  db.prepare(`INSERT INTO page_revisions (page_id, book_id, body_html, source, created_at)
              VALUES (?, ?, ?, 'main', ?)`)
    .run(p.id, BOOK, `<img src="/content/page-image/${inRevision}">`, new Date().toISOString());
  db.prepare(`INSERT INTO book_snapshots (book_id, seq, label, content_json, created_at)
              VALUES (?, 1, 'F', ?, ?)`)
    .run(BOOK, JSON.stringify({ html: `<img src=\\"/content/page-image/${inSnapshot}\\">` }), new Date().toISOString());
  db.prepare('INSERT INTO page_blog_meta (page_id, book_id, featured_image_id) VALUES (?, ?, ?)')
    .run(p.id, BOOK, featured);

  const summary = runCacheCleanup();
  const entry = summary.tables.find((t) => t.table === 'page_images');
  assert.ok(entry, 'page_images steht in der Cleanup-Policy');
  assert.equal(entry.removed, 1);
  assert.equal(exists(orphanOld), false);
  for (const id of [inText, inOtherText, inRevision, inSnapshot, featured, orphanYoung]) {
    assert.equal(exists(id), true, `Bild ${id} muss bleiben`);
  }
});

test('Nachtlauf: Präfix-Treffer schützt kein anderes Bild (ID 1 ≠ ID 12)', async () => {
  const p = await page('C');
  const a = img(p.id);
  const b = img(p.id);
  age(a, GRACE_DAYS + 1); age(b, GRACE_DAYS + 1);
  setBody(p.id, `<img src="/content/page-image/${a}9">`);
  pruneOrphanPageImages();
  assert.equal(exists(a), false);
  assert.equal(exists(b), false);
});

test('copyPageImage: eigene Seite / fehlend / nicht lesbar → null, sonst neue Zeile', async () => {
  const src = await page('Q');
  const dst = await page('Z');
  const id = img(src.id);
  assert.equal(copyPageImage(id, src.id, () => true), null);
  assert.equal(copyPageImage(999999, dst.id, () => true), null);
  assert.equal(copyPageImage(id, dst.id, () => false), null);
  assert.equal(copyPageImage(id, dst.id, undefined), null);
  let seenBook = null;
  const copy = copyPageImage(id, dst.id, (bookId) => { seenBook = bookId; return true; });
  assert.ok(Number.isInteger(copy) && copy !== id);
  assert.equal(seenBook, BOOK);
  const row = getPageImage(copy);
  assert.equal(Number(row.page_id), dst.id);
  assert.deepEqual(Buffer.from(row.image), Buffer.from([1]));
  assert.equal(exists(id), true, 'Quelle bleibt');
});
