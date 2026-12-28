'use strict';
// Gezogene Reihenfolge der Boards im .swbook: `sort_order` von Ideen und
// Fundstücken reist mit. Ein Bundle ist fremde Eingabe — ein fehlender oder
// ungültiger Rang (ältere oder handgebaute Datei) wird 0 = nie einsortiert.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('board-order-bundle');

require('../../db/migrations');
const { db } = require('../../db/connection');
const ideenDb = require('../../db/ideen');
const { createItem } = require('../../db/research-items');
const { setItemRanks } = require('../../db/research-order');
const { collectAnalysis, restoreExtras } = require('../../db/book-migration-data');
const { collectResearch, restoreResearch } = require('../../db/book-migration-data/research');

const A = 'a@x.de';
const now = new Date().toISOString();
db.prepare('INSERT INTO app_users (email, display_name, created_at) VALUES (?,?,?)').run(A, A, now);
for (const id of [1, 2]) {
  db.prepare('INSERT INTO books (book_id, name, owner_email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, `Buch ${id}`, A, now, now);
}
// Durch JSON wie in der echten Datei.
const viaFile = (x) => JSON.parse(JSON.stringify(x));

test('swbook: Reihenfolge der Ideen reist mit', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(content => ideenDb.createIdee({ bookId: 1, userEmail: A, content }));
  ideenDb.reorderIdeen(1, A, [b, c, a]);
  const data = viaFile(collectAnalysis(1, A));
  data.ideen.push({ ...data.ideen[0], id: 9001, content: 'alt', sort_order: undefined }, { ...data.ideen[0], id: 9002, content: 'kaputt', sort_order: 'x' });
  restoreExtras(2, { analysis: data }, { pageIdMap: new Map() }, A);
  const ranks = Object.fromEntries(db.prepare('SELECT content, sort_order FROM ideen WHERE book_id = 2').all().map(r => [r.content, r.sort_order]));
  assert.deepEqual(ranks, { b: 1, c: 2, a: 3, alt: 0, kaputt: 0 });
});

test('swbook: Reihenfolge der Fundstücke reist mit', () => {
  const [a, b] = ['a', 'b'].map(title => createItem({ bookId: 1, userEmail: A, kind: 'note', title }));
  setItemRanks(1, [{ id: b, sort_order: 1 }, { id: a, sort_order: 2 }]);
  const data = viaFile(collectResearch(1));
  data.items.push({ id: 9001, kind: 'note', title: 'alt' }, { id: 9002, kind: 'note', title: 'kaputt', sort_order: -3 });
  restoreResearch(2, data, { pageOf: () => null, chapterOf: () => null, email: A });
  const ranks = Object.fromEntries(db.prepare('SELECT title, sort_order FROM research_items WHERE book_id = 2').all().map(r => [r.title, r.sort_order]));
  assert.deepEqual(ranks, { b: 1, a: 2, alt: 0, kaputt: 0 });
});
