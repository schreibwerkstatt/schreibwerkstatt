'use strict';
// Datumsfilter `zeitraum` der Text-Werkzeuge (routes/jobs/chat-tools/shared.js#zeitraumFilter):
// nur Abschnitte des eigenen Buchs, datiert über den Abschnittsnamen, einmal je Lauf.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('chat-tools-zeitraum');

require('../../db/migrations');
const { db } = require('../../db/connection');
const { zeitraumFilter } = require('../../routes/jobs/chat-tools/shared');

const BOOK = 83001;
const OTHER = 83002;
const NOW = '2026-01-01T00:00:00.000Z';
for (const id of [BOOK, OTHER]) {
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, `B${id}`, NOW, NOW);
}
const page = (id, book, name) => db.prepare('INSERT INTO pages (page_id, book_id, page_name) VALUES (?, ?, ?)').run(id, book, name);
page(830101, BOOK, '2005-03-01');
page(830102, BOOK, '2005-04-12 Umzug');
page(830103, BOOK, 'Vorwort');
page(830201, OTHER, '2005-03-02');

test('zeitraumFilter: Abschnitte des eigenen Buchs im Bereich, undatierte zählen nicht', () => {
  const { filter: r, fields } = zeitraumFilter({ bookId: BOOK }, '2005-03');
  assert.deepEqual([...r.pageIds], [830101]);
  assert.deepEqual(r.range, { from: '2005-03-01', to: '2005-03-31' });
  assert.deepEqual(fields, { zeitraum: '2005-03-01..2005-03-31' });
});

test('zeitraumFilter: kein Filter, ungültige Form, Buch ohne Daten', () => {
  assert.deepEqual(zeitraumFilter({ bookId: BOOK }, ''), { filter: null, fields: {} });
  assert.equal(zeitraumFilter({ bookId: BOOK }, '2005..2006..2007').errorKey, 'chat.toolError.invalidParam');
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(83003, 'leer', NOW, NOW);
  page(830301, 83003, 'Kapitel eins');
  // Ein Roman hat keine datierten Abschnitte: ungefiltert weiter, mit Hinweis — ein
  // Fehler verwürfe die ganze Suche.
  const r = zeitraumFilter({ bookId: 83003 }, '2005');
  assert.equal(r.error, undefined);
  assert.equal(r.filter, null);
  assert.match(r.fields.zeitraum_ignoriert, /nicht nach Zeitraum gefiltert/);
});

test('zeitraumFilter: datiert einmal je Lauf (ctx), ein neuer Lauf sieht neue Abschnitte', () => {
  const ctx = { bookId: BOOK };
  assert.equal(zeitraumFilter(ctx, '2005').filter.pageIds.size, 2);
  page(830104, BOOK, '2005-05-05');
  assert.equal(zeitraumFilter(ctx, '2005').filter.pageIds.size, 2, 'derselbe Lauf: gemerkte Datierung');
  assert.equal(zeitraumFilter({ bookId: BOOK }, '2005').filter.pageIds.size, 3, 'neuer Lauf: frisch datiert');
});
