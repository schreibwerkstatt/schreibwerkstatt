'use strict';
// Abschnitts-Chat: nur Recherche-Einträge und Quellen, die eindeutig an DIESEM
// Abschnitt hängen (routes/jobs/chat/page-chat-recherche.js, docs/chats/abschnitts-chat.md#abschnitts-chat).
// Recherche = am Abschnitt verknüpft oder Befund hier; Kapitel-Links, archivierte
// und verworfene Einträge nicht. Quellen = Beleg im Abschnitt + dem Buch zugeordnet.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('page-chat-recherche');
delete process.env.ADMIN_EMAIL;

require('../../db/migrations');
const { db } = require('../../db/connection');
const { loadPageRecherche, loadPageQuellen } = require('../../routes/jobs/chat/page-chat-recherche');

const USER = 'autor@x.ch';
const NOW = '2026-12-01T10:00:00.000Z';
const BOOK = 9401;
const KAP = 94011;    // Kapitel mit zwei Abschnitten
const PAGE = 94020;
const NACHBAR = 94021;

db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(USER, 'A');
db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
  .run(BOOK, 'Buch', NOW, NOW, USER);
db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)')
  .run(KAP, BOOK, 'Kapitel', NOW);
for (const [id, pos] of [[PAGE, 0], [NACHBAR, 1]]) {
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, position, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, BOOK, KAP, 'A' + id, '<p>x</p>', pos, NOW);
}

function item(title, { status = 'offen', archived = 0 } = {}) {
  return Number(db.prepare(`INSERT INTO research_items (book_id, user_email, kind, title, body, status, archived)
    VALUES (?, ?, 'fact', ?, ?, ?, ?)`).run(BOOK, USER, title, `Text zu ${title}`, status, archived).lastInsertRowid);
}
function link(itemId, kind, id) {
  db.prepare(`INSERT INTO research_item_links (item_id, target_kind, ${kind}_id) VALUES (?, ?, ?)`).run(itemId, kind, id);
}

const amAbschnitt = item('am Abschnitt');
link(amAbschnitt, 'page', PAGE);
const mitBefund = item('mit Befund');
db.prepare(`INSERT INTO research_item_findings (item_id, book_id, page_id, typ, stelle, erklaerung)
  VALUES (?, ?, ?, 'widerspruch', 'um sieben', 'laut Fahrplan 6.12')`).run(mitBefund, BOOK, PAGE);
link(item('am Kapitel'), 'chapter', KAP);
link(item('am Nachbarn'), 'page', NACHBAR);
link(item('verworfen', { status: 'verworfen' }), 'page', PAGE);
link(item('archiviert', { archived: 1 }), 'page', PAGE);

test('Recherche: nur Abschnitts-Link und Befund hier, Befund zuerst', () => {
  const rows = loadPageRecherche(BOOK, PAGE);
  assert.deepEqual(rows.map(r => r.title), ['mit Befund', 'am Abschnitt']);
  const [befund, verknuepft] = rows;
  assert.equal(befund.verknuepft, false);
  assert.deepEqual(befund.befunde, [{ typ: 'widerspruch', stelle: 'um sieben', erklaerung: 'laut Fahrplan 6.12' }]);
  assert.equal(verknuepft.verknuepft, true);
  assert.equal(verknuepft.body, 'Text zu am Abschnitt');
});

function source(title, { linked = true, citeAt = null, count = 1, offset = 0 } = {}) {
  const id = Number(db.prepare(`INSERT INTO sources (owner_email, csl_type, authors, title, year)
    VALUES (?, 'book', '[{"family":"Muster","given":"Anna"}]', ?, '2019')`).run(USER, title).lastInsertRowid);
  if (linked) db.prepare('INSERT INTO book_source_links (book_id, source_id, created_at) VALUES (?, ?, ?)').run(BOOK, id, NOW);
  if (citeAt) db.prepare('INSERT INTO source_citations (source_id, page_id, count, first_offset) VALUES (?, ?, ?, ?)').run(id, citeAt, count, offset);
  return id;
}

source('zweiter Beleg', { citeAt: PAGE, offset: 50 });
source('erster Beleg', { citeAt: PAGE, count: 3, offset: 10 });
source('nur zugeordnet');
source('beim Nachbarn', { citeAt: NACHBAR });
source('fremdes Buch', { linked: false, citeAt: PAGE });

test('Quellen: im Abschnitt belegt und dem Buch zugeordnet, in Textreihenfolge', () => {
  const rows = loadPageQuellen(BOOK, PAGE);
  assert.deepEqual(rows.map(r => r.title), ['erster Beleg', 'zweiter Beleg']);
  assert.equal(rows[0].belege, 3);
  assert.deepEqual(rows[0].authors, ['Muster, Anna']);
  assert.equal(rows[0].year, '2019');
});

test('Abschnitt ohne Material: leere Listen', () => {
  const leer = 94099;
  db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, body_html, position, updated_at) VALUES (?, ?, ?, ?, ?, 2, ?)')
    .run(leer, BOOK, KAP, 'leer', '<p>x</p>', NOW);
  assert.deepEqual(loadPageRecherche(BOOK, leer), []);
  assert.deepEqual(loadPageQuellen(BOOK, leer), []);
});
