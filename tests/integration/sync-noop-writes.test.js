'use strict';
// Ein Abgleich ohne Änderung schreibt Buchzeile und Vorschautexte nicht neu.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');

let contentStore, syncBook, books, db, bookId;
const pageIds = [];
const OLD = '2020-01-01T00:00:00.000Z';

test.before(async () => {
  bootstrap();
  contentStore = require('../../lib/content-store');
  ({ syncBook } = require('../../routes/sync'));
  books = require('../../db/books');
  db = require('../../db/connection').db;
  bookId = (await contentStore.createBook({ name: 'Ruhe' }, { session: { user: { email: 'n@x.test' } } })).id;
  for (let i = 0; i < 25; i++) {
    pageIds.push((await contentStore.createPage({ book_id: bookId, name: `S${i}`, html: `<p>Satz ${i}.</p>` }, null)).id);
  }
  await syncBook(bookId, null);
});

const stamp = () => db.prepare('SELECT name, slug, updated_at FROM books WHERE book_id = ?').get(bookId);
const age = () => db.prepare('UPDATE books SET updated_at = ? WHERE book_id = ?').run(OLD, bookId);

test('zweiter syncBook ohne Änderung: keine Vorschau, kein Buch-Zeitstempel', async () => {
  db.exec(`CREATE TEMP TABLE w (id);
    CREATE TEMP TRIGGER w_p AFTER UPDATE OF preview_text ON pages BEGIN INSERT INTO w VALUES (NEW.page_id); END;`);
  const written = () => db.prepare('SELECT id FROM w').pluck().all();
  age();
  await syncBook(bookId, null);
  assert.deepEqual(written(), []);
  assert.equal(stamp().updated_at, OLD);

  await contentStore.savePage(pageIds[3], { html: '<p>Neu.</p>' }, null);
  db.exec('DELETE FROM w');
  await syncBook(bookId, null);
  assert.deepEqual(written(), [pageIds[3]]);
  assert.equal(db.prepare('SELECT preview_text FROM pages WHERE page_id = ?').pluck().get(pageIds[3]), 'Neu.');
  db.exec('DROP TRIGGER w_p; DROP TABLE w;');
});

test('upsertBook / upsertBookByName schreiben nur eine echte Änderung', () => {
  const { name, slug } = stamp();
  age();
  books.upsertBook({ id: bookId, name, slug });
  books.upsertBookByName(bookId, name);
  assert.equal(stamp().updated_at, OLD);

  books.upsertBook({ id: bookId, name, slug: 'neuer-slug' });
  assert.equal(stamp().slug, 'neuer-slug');
  assert.notEqual(stamp().updated_at, OLD);
  age();
  books.upsertBook({ id: bookId, name, slug: null });
  assert.equal(stamp().slug, null);
  assert.notEqual(stamp().updated_at, OLD);
  age();
  books.upsertBookByName(bookId, 'Lärm');
  assert.equal(stamp().name, 'Lärm');
  assert.notEqual(stamp().updated_at, OLD);
});
