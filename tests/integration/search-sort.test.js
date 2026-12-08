'use strict';
// Treffer-Sortierung der Volltextsuche (lib/search/sort.js): Titel auf-/absteigend,
// zuletzt erstellt, zuletzt aktualisiert, Buchreihenfolge; Blaettern ueber die
// sortierte Menge; created_at beim Anlegen ueber den Content-Store.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

function _bootstrap() {
  const dir = mkdtempSync(join(tmpdir(), 'search-sort-'));
  process.env.DB_PATH = join(dir, 'test.db');
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test';
  for (const key of Object.keys(require.cache)) {
    if (key.includes('/db/') || key.includes('/lib/')) delete require.cache[key];
  }
  require('../../db/connection');
  require('../../db/migrations').runMigrations();
  return {
    db: require('../../db/connection').db,
    search: require('../../lib/search'),
    sort: require('../../lib/search/sort'),
    teardown: () => { try { rmSync(dir, { recursive: true, force: true }); } catch (_e) {} },
  };
}

function _seedBook(db, name) {
  const now = new Date().toISOString();
  return db.prepare(`INSERT INTO books (name, slug, owner_email, created_at, updated_at) VALUES (?, ?, 'a@b', ?, ?)`)
    .run(name, name.toLowerCase().replace(/\s+/g, '-'), now, now).lastInsertRowid;
}

function _seedChapter(db, bookId, name, position) {
  return db.prepare(`INSERT INTO chapters (book_id, chapter_name, position, updated_at, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(bookId, name, position, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z').lastInsertRowid;
}

function _seedPage(db, search, bookId, { name, chapterId = null, position, created, updated }) {
  const id = db.prepare(`
    INSERT INTO pages (book_id, chapter_id, page_name, body_html, position, created_at, updated_at, local_updated_at)
    VALUES (?, ?, ?, '<p>Der Leuchtturm steht am Meer.</p>', ?, ?, ?, ?)
  `).run(bookId, chapterId, name, position, created, updated, updated).lastInsertRowid;
  search.upsertPage(id);
  return id;
}

// Buch mit zwei Kapiteln; Titel, Anlage, Aenderung und Lesereihenfolge laufen
// absichtlich gegeneinander, damit jede Sortierung eine andere Folge ergibt.
function _fixture(db, search) {
  const bookId = _seedBook(db, 'Testbuch');
  const ch1 = _seedChapter(db, bookId, 'Erstes', 1);
  const ch2 = _seedChapter(db, bookId, 'Zweites', 2);
  const ids = {
    berta: _seedPage(db, search, bookId, { name: 'berta', chapterId: ch1, position: 1, created: '2026-03-01T00:00:00.000Z', updated: '2026-05-01T00:00:00.000Z' }),
    Anna: _seedPage(db, search, bookId, { name: 'Anna', chapterId: ch2, position: 1, created: '2026-01-01T00:00:00.000Z', updated: '2026-06-01T00:00:00.000Z' }),
    Äpfel: _seedPage(db, search, bookId, { name: 'Äpfel', chapterId: ch1, position: 2, created: '2026-04-01T00:00:00.000Z', updated: '2026-02-01T00:00:00.000Z' }),
    leer: _seedPage(db, search, bookId, { name: '', chapterId: ch2, position: 2, created: '2026-02-01T00:00:00.000Z', updated: '2026-01-15T00:00:00.000Z' }),
  };
  return { bookId, ids };
}

const _titles = (r) => r.hits.map(h => h.title);

test('Titel A–Z: sprachbewusst (Ä bei A, Gross/Klein egal), ohne Titel am Ende', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const { bookId } = _fixture(db, search);
    const r = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'title_asc', locale: 'de' });
    assert.deepEqual(_titles(r), ['Anna', 'Äpfel', 'berta', '']);
    assert.match(r.hits[0].snippet, /<mark>Leuchtturm<\/mark>/);
  } finally { teardown(); }
});

test('Titel Z–A: umgekehrt, ohne Titel bleibt am Ende', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const { bookId } = _fixture(db, search);
    const r = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'title_desc', locale: 'de' });
    assert.deepEqual(_titles(r), ['berta', 'Äpfel', 'Anna', '']);
  } finally { teardown(); }
});

test('Zuletzt erstellt / zuletzt aktualisiert: neueste zuerst', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const { bookId } = _fixture(db, search);
    const created = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'created' });
    assert.deepEqual(_titles(created), ['Äpfel', 'berta', '', 'Anna']);
    const updated = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'updated' });
    assert.deepEqual(_titles(updated), ['Anna', 'berta', 'Äpfel', '']);
  } finally { teardown(); }
});

test('Buchreihenfolge: Kapitel vor seinen Abschnitten, wie im Inhaltsverzeichnis', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const { bookId } = _fixture(db, search);
    // Kapitelnamen treffen ebenfalls: «Zweites» matcht nur sich selbst.
    const r = await sort.querySorted('leuchtturm', { bookId, kinds: ['page', 'chapter'], sort: 'book_order' });
    assert.deepEqual(_titles(r), ['berta', 'Äpfel', 'Anna', '']);
  } finally { teardown(); }
});

test('Blaettern: offset/limit schneiden die sortierte Menge, more stimmt', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const { bookId } = _fixture(db, search);
    const p1 = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'title_asc', limit: 2, offset: 0 });
    const p2 = await sort.querySorted('leuchtturm', { bookId, kinds: ['page'], sort: 'title_asc', limit: 2, offset: 2 });
    assert.deepEqual(_titles(p1), ['Anna', 'Äpfel']);
    assert.equal(p1.more, true);
    assert.deepEqual(_titles(p2), ['berta', '']);
    assert.equal(p2.more, false);
  } finally { teardown(); }
});

test('parseSort: Unbekanntes faellt auf Relevanz', () => {
  const { sort, teardown } = _bootstrap();
  try {
    assert.equal(sort.parseSort('created'), 'created');
    assert.equal(sort.parseSort('drop table'), 'relevance');
    assert.equal(sort.parseSort(undefined), 'relevance');
  } finally { teardown(); }
});

test('Content-Store setzt created_at beim Anlegen von Kapitel und Abschnitt', async () => {
  const { db, teardown } = _bootstrap();
  try {
    const contentStore = require('../../lib/content-store');
    const bookId = _seedBook(db, 'Anlage');
    const ch = await contentStore.createChapter({ book_id: bookId, name: 'K' });
    const pg = await contentStore.createPage({ book_id: bookId, chapter_id: ch.id, name: 'S', html: '<p>x</p>' });
    const chRow = db.prepare('SELECT created_at FROM chapters WHERE chapter_id = ?').get(ch.id);
    const pgRow = db.prepare('SELECT created_at FROM pages WHERE page_id = ?').get(pg.id);
    assert.match(chRow.created_at || '', /^\d{4}-\d\d-\d\dT.*Z$/);
    assert.match(pgRow.created_at || '', /^\d{4}-\d\d-\d\dT.*Z$/);
  } finally { teardown(); }
});
