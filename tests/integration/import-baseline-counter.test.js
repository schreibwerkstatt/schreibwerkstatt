'use strict';
// Integration test: kumulativer Import-Zaehler in book_stats_history
// (lib/import-baseline.js + routes/sync.js, docs/my-stats.md „Importe").

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');

let ctx;
let contentStore;
let db;

test.before(() => {
  ctx = bootstrap();
  contentStore = require('../../lib/content-store');
  ({ db } = require('../../db/connection'));
});
test.after(() => { ctx.cleanup(); });

const logger = { info() {}, warn(m) { throw new Error(m); } };
const row = (bookId, day) => db.prepare(
  'SELECT chars, imported_chars, imported_words, imported_pages FROM book_stats_history WHERE book_id = ? AND recorded_at = ?'
).get(bookId, day);

test('seedImportBaseline bucht nur den Import-Zuwachs, Sync erbt und behaelt ihn', async () => {
  const { syncBook } = require('../../routes/sync');
  const { seedImportBaseline } = require('../../lib/import-baseline');
  const { localIsoDate, localIsoDaysAgo } = require('../../lib/local-date');
  const userEmail = 'tester@test.dev';
  const book = await contentStore.createBook({ name: 'Import', owner_email: userEmail }, null);

  // Bestand vor dem Import, gesynct (page_stats gefuellt).
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Alt', html: '<p>Schon da.</p>' }, null);
  await syncBook(book.id, null);
  const before = row(book.id, localIsoDate());
  assert.equal(before.imported_chars, 0);

  // Import: zwei neue Abschnitte, danach die Baseline.
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Neu 1', html: '<p>Importierter Text eins.</p>' }, null);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Neu 2', html: '<p>Importierter Text zwei.</p>' }, null);
  await seedImportBaseline(book.id, userEmail, logger, 'Test-Import');

  const today = row(book.id, localIsoDate());
  assert.equal(today.imported_chars, today.chars - before.chars, 'genau der Zuwachs des Imports');
  assert.equal(today.imported_pages, 2);
  assert.ok(today.imported_words > 0);
  assert.deepEqual(row(book.id, localIsoDaysAgo(1)), today, 'Vortags-Baseline traegt den Zaehler mit');

  // Re-Sync am selben Tag laesst den Zaehler stehen.
  await syncBook(book.id, null);
  assert.equal(row(book.id, localIsoDate()).imported_chars, today.imported_chars);

  // Neue Tageszeile erbt vom juengsten Vorgaenger: heutige Zeile auf gestern
  // zurueckdatieren (Baseline vorher weg), dann neu syncen.
  db.prepare('DELETE FROM book_stats_history WHERE book_id = ? AND recorded_at = ?').run(book.id, localIsoDaysAgo(1));
  db.prepare('UPDATE book_stats_history SET recorded_at = ? WHERE book_id = ? AND recorded_at = ?')
    .run(localIsoDaysAgo(1), book.id, localIsoDate());
  await syncBook(book.id, null);
  assert.equal(row(book.id, localIsoDate()).imported_chars, today.imported_chars);
});

test('Import in ein Buch mit echtem Vortags-Snapshot laesst den Vortag stehen', async () => {
  const { syncBook } = require('../../routes/sync');
  const { seedImportBaseline } = require('../../lib/import-baseline');
  const { localIsoDate, localIsoDaysAgo } = require('../../lib/local-date');
  const userEmail = 'tester@test.dev';
  const book = await contentStore.createBook({ name: 'Bestand', owner_email: userEmail }, null);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Alt', html: '<p>Gestern geschrieben.</p>' }, null);
  await syncBook(book.id, null);
  // Heutige Zeile wird zum echten Nacht-Snapshot von gestern.
  db.prepare('UPDATE book_stats_history SET recorded_at = ? WHERE book_id = ? AND recorded_at = ?')
    .run(localIsoDaysAgo(1), book.id, localIsoDate());
  const yesterday = row(book.id, localIsoDaysAgo(1));

  // Heute: erst geschrieben, dann importiert.
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Heute', html: '<p>Heute von Hand geschrieben.</p>' }, null);
  await syncBook(book.id, null);
  const written = row(book.id, localIsoDate()).chars - yesterday.chars;
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Import', html: '<p>Importierter Abschnitt mit Text.</p>' }, null);
  await seedImportBaseline(book.id, userEmail, logger, 'Test-Import');

  assert.deepEqual(row(book.id, localIsoDaysAgo(1)), yesterday, 'Vortags-Snapshot unveraendert');
  const today = row(book.id, localIsoDate());
  assert.equal((today.chars - today.imported_chars) - (yesterday.chars - yesterday.imported_chars), written,
    'heute geschrieben = Zuwachs ohne Import');
});

test('Umzug mit mitgebrachtem Verlauf: nur der Zuwachs seit dem letzten Snapshot zaehlt als Import', async () => {
  const { syncBook } = require('../../routes/sync');
  const { seedImportBaseline } = require('../../lib/import-baseline');
  const { localIsoDate, localIsoDaysAgo } = require('../../lib/local-date');
  const userEmail = 'tester@test.dev';
  const book = await contentStore.createBook({ name: 'Umzug', owner_email: userEmail }, null);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Alt', html: '<p>Drei Jahre Arbeit an diesem Text.</p>' }, null);
  await syncBook(book.id, null);
  // Stand wie nach restoreExtras: Verlauf aus der .swbook-Datei da, page_stats leer.
  db.prepare('UPDATE book_stats_history SET recorded_at = ? WHERE book_id = ?').run(localIsoDaysAgo(3), book.id);
  db.prepare('DELETE FROM page_stats WHERE book_id = ?').run(book.id);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Neu', html: '<p>Nach dem Snapshot.</p>' }, null);

  await seedImportBaseline(book.id, userEmail, logger, '.swbook-Import');
  const old = row(book.id, localIsoDaysAgo(3));
  const today = row(book.id, localIsoDate());
  assert.equal(today.imported_chars, today.chars - old.chars, 'der mitgebrachte Umfang wurde geschrieben, nicht importiert');
  assert.equal(today.imported_pages, 1);
});

test('Tages-Snapshot nicht geschrieben: der Import-Zuwachs geht nicht still verloren', async () => {
  const { seedImportBaseline } = require('../../lib/import-baseline');
  const { localIsoDate } = require('../../lib/local-date');
  const book = await contentStore.createBook({ name: 'Luecke', owner_email: 'tester@test.dev' }, null);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'A', html: '<p>Importierter Text.</p>' }, null);
  // Erster Sync laedt den Abschnitt nicht (Batch-Fehler) → snapshot:false.
  const real = contentStore.loadPagesBatch;
  let calls = 0;
  contentStore.loadPagesBatch = function (...args) {
    if (calls++ === 0) throw new Error('kurz weg');
    return real.apply(this, args);
  };
  const warns = [];
  try { await seedImportBaseline(book.id, 'tester@test.dev', { info() {}, warn: (m) => warns.push(m) }, 'Test-Import'); }
  finally { contentStore.loadPagesBatch = real; }
  assert.ok(calls > 1, 'zweiter Anlauf');
  const today = row(book.id, localIsoDate());
  assert.equal(today?.imported_chars, today?.chars);
  assert.ok(today?.imported_chars > 0);
});

test('Zweiter Sync-Anlauf ohne Tages-Snapshot: weder Zähler noch Vortags-Baseline', async () => {
  const sync = require('../../routes/sync');
  const { seedImportBaseline } = require('../../lib/import-baseline');
  const { localIsoDate, localIsoDaysAgo } = require('../../lib/local-date');
  const book = await contentStore.createBook({ name: 'Aussetzer', owner_email: 'tester@test.dev' }, null);
  await contentStore.createPage({ book_id: book.id, chapter_id: null, name: 'Alt', html: '<p>Schon da.</p>' }, null);
  await sync.syncBook(book.id, null);
  const before = row(book.id, localIsoDate());
  const real = sync.syncBook;
  const warnings = [];
  let calls = 0;
  sync.syncBook = async () => { calls++; return { snapshot: false }; };
  try {
    await seedImportBaseline(book.id, 'tester@test.dev', { info() {}, warn: (m) => warnings.push(m) }, 'Test-Import');
  } finally { sync.syncBook = real; }
  assert.equal(calls, 2);
  assert.equal(warnings.length, 1);
  assert.deepEqual(row(book.id, localIsoDate()), before);
  assert.equal(row(book.id, localIsoDaysAgo(1)), undefined, 'kein Vortag aus einem Stand ohne den Import');
});
