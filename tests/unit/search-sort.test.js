'use strict';
// Treffer-Sortierung der Volltextsuche (lib/search/sort.js): Titel auf-/absteigend,
// zuletzt erstellt, zuletzt aktualisiert, Buchreihenfolge; Blaettern ueber die
// sortierte Menge; created_at beim Anlegen ueber den Content-Store.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { bootstrapSearchDb } = require('./_helpers/search-db');

function _bootstrap() {
  const ctx = bootstrapSearchDb('search-sort-');
  return { ...ctx, sort: require('../../lib/search/sort') };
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

// Command-Palette: erledigte/verworfene Ideen hinter offene, vor dem Seitenschnitt;
// jeder Ideen-Treffer traegt seinen Status.
test('closedLast: abgeschlossene Ideen nach hinten, auch zur Relevanz; Status am Treffer', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const bookId = _seedBook(db, 'Ideenbuch');
    db.prepare(`INSERT OR IGNORE INTO app_users (email) VALUES ('a@b')`).run();
    const now = new Date().toISOString();
    const idea = (content, status) => {
      const id = db.prepare(`INSERT INTO ideen (book_id, user_email, content, status, created_at, updated_at) VALUES (?, 'a@b', ?, ?, ?, ?)`)
        .run(bookId, content, status, now, now).lastInsertRowid;
      search.upsertIdea(id);
      return id;
    };
    // Kurze erledigte Idee: bm25 setzt sie ohne closedLast vor die lange offene.
    const done = idea('Urs', 'erledigt');
    const dropped = idea('Urs Urs', 'verworfen');
    const open = idea('Urs kommt spaeter noch einmal ausfuehrlich vor, mit viel Text drumherum', 'offen');
    const plain = await sort.querySorted('urs', { bookId, kinds: ['idea'], sort: 'relevance', limit: 1 });
    assert.notEqual(plain.hits[0].entity_id, open);
    const r = await sort.querySorted('urs', { bookId, kinds: ['idea'], sort: 'relevance', closedLast: true, limit: 1 });
    assert.deepEqual(r.hits.map(h => h.entity_id), [open]);
    assert.equal(r.more, true);
    const all = await sort.querySorted('urs', { bookId, kinds: ['idea'], sort: 'relevance', closedLast: true });
    assert.equal(all.hits[0].entity_id, open);
    assert.deepEqual(new Set(all.hits.slice(1).map(h => h.entity_id)), new Set([done, dropped]));
    sort.attachStatus(all.hits);
    assert.deepEqual(all.hits.map(h => h.status), ['offen', ...all.hits.slice(1).map(h => h.entity_id === done ? 'erledigt' : 'verworfen')]);
  } finally { teardown(); }
});

// Recherche und Plot-Beats: Status (+ Archiv) am Treffer, Abgeschlossenes nach hinten.
// Beats laufen ueber db/plot — der Index folgt Anlegen, Aendern, Loeschen und
// dem Loeschen des Akts (CASCADE) ohne Zutun des Aufrufers.
test('closedLast/attachStatus: Recherche (Stufe + Archiv) und Beats (Stufe + verworfen)', async () => {
  const { db, search, sort, teardown } = _bootstrap();
  try {
    const bookId = _seedBook(db, 'Plotbuch');
    db.prepare(`INSERT OR IGNORE INTO app_users (email) VALUES ('a@b')`).run();
    const now = new Date().toISOString();
    const research = (title, status, archived = 0) => {
      const id = db.prepare(`INSERT INTO research_items (book_id, user_email, title, body, status, archived, created_at, updated_at) VALUES (?, 'a@b', ?, '', ?, ?, ?, ?)`)
        .run(bookId, title, status, archived, now, now).lastInsertRowid;
      search.upsertResearch(id);
      return id;
    };
    const rDone = research('Urs', 'eingearbeitet');
    const rArch = research('Urs Urs', 'offen', 1);
    const rOpen = research('Urs und noch sehr viel mehr Text, damit bm25 ihn hinten sieht', 'in_arbeit');
    const r = await sort.querySorted('urs', { bookId, kinds: ['research'], sort: 'relevance', closedLast: true });
    assert.equal(r.hits[0].entity_id, rOpen);
    sort.attachStatus(r.hits);
    const byId = new Map(r.hits.map(h => [h.entity_id, h]));
    assert.equal(byId.get(rDone).status, 'eingearbeitet');
    assert.equal(byId.get(rArch).archived, true);
    assert.equal(byId.get(rOpen).archived, undefined);

    const plot = require('../../db/plot');
    const act = plot.createAct(bookId, 'a@b', { name: 'Akt' });
    const bIn = plot.createBeat(bookId, act.id, 'a@b', { titel: 'Urs', status: 'im_buch' });
    const bOff = plot.createBeat(bookId, act.id, 'a@b', { titel: 'Urs Urs' });
    const bOpen = plot.createBeat(bookId, act.id, 'a@b', { titel: 'Urs', beschreibung: 'kommt spaeter noch ausfuehrlich vor, mit viel Text drumherum' });
    plot.updateBeat(bOff.id, { verworfen: 1 });
    const scope = { bookId, kinds: ['beat'], user: 'a@b' };
    const b = await sort.querySorted('urs', { ...scope, sort: 'relevance', closedLast: true });
    assert.equal(b.hits.length, 3);
    assert.equal(b.hits[0].entity_id, bOpen.id);
    sort.attachStatus(b.hits);
    const st = new Map(b.hits.map(h => [h.entity_id, h.status]));
    assert.deepEqual([st.get(bIn.id), st.get(bOff.id), st.get(bOpen.id)], ['im_buch', 'verworfen', 'geplant']);
    // Fremder User sieht die Beats nicht (Daten pro User).
    assert.equal(search.query('urs', { bookId, kinds: ['beat'], user: 'x@y' }).hits.length, 0);
    // Titel geaendert → neuer Begriff gefunden; geloescht → weg; Akt geloescht → alle weg.
    plot.updateBeat(bOpen.id, { titel: 'Leuchtturm' });
    assert.equal(search.query('leuchtturm', scope).hits.length, 1);
    plot.deleteBeat(bIn.id);
    assert.equal(search.query('urs', scope).hits.length, 1);
    plot.deleteAct(act.id);
    assert.equal(search.query('urs', scope).hits.length + search.query('leuchtturm', scope).hits.length, 0);
  } finally { teardown(); }
});

test('rebuildKindForBook: Beats und Ideen eines Buchs aus der Quelltabelle neu', async () => {
  const { db, search, teardown } = _bootstrap();
  try {
    const bookId = _seedBook(db, 'Importbuch');
    db.prepare(`INSERT OR IGNORE INTO app_users (email) VALUES ('a@b')`).run();
    const plot = require('../../db/plot');
    const act = plot.createAct(bookId, 'a@b', { name: 'Akt' });
    // Sammel-INSERT wie der .swbook-Import: am Index vorbei.
    db.prepare(`INSERT INTO plot_beats (book_id, act_id, user_email, titel) VALUES (?, ?, 'a@b', 'Leuchtturm')`).run(bookId, act.id);
    assert.equal(search.query('leuchtturm', { bookId, kinds: ['beat'] }).hits.length, 0);
    search.rebuildKindForBook('beat', bookId);
    assert.equal(search.query('leuchtturm', { bookId, kinds: ['beat'] }).hits.length, 1);
  } finally { teardown(); }
});
