'use strict';
// Index-Nachführung nach einem Katalog-Lauf (lib/search/refresh-kinds.js): vollständig,
// ohne Lücke in der Suche und in Häppchen, die andere User durchlassen.
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('search-refresh-kinds');

require('../../db/migrations');
const { db } = require('../../db/connection');
const search = require('../../lib/search');

const U = 'autor@x.ch', T = '2026-01-01T00:00:00.000Z';
const B = 7001, ANDERES = 7002;
db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(U, 'A');
for (const b of [B, ANDERES]) db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?,?,?,?,?)').run(b, `Buch ${b}`, T, T, U);
const insOrt = db.prepare('INSERT INTO locations (id, book_id, loc_id, name, beschreibung, user_email, updated_at, sort_order) VALUES (?,?,?,?,?,?,?,0)');
const imIndex = (kind, book) => db.prepare('SELECT entity_id id, title FROM search_index WHERE kind = ? AND book_id = ? ORDER BY 1').all(kind, book);

test('Neues, Geändertes und Verschwundenes; ein anderes Buch bleibt unberührt', async () => {
  for (const [id, b, name] of [[1, B, 'Alt'], [2, B, 'Weg'], [3, B, 'Neu'], [9, ANDERES, 'Fremd']]) insOrt.run(id, b, `ort_${id}`, name, '', U, T);
  for (const id of [1, 2, 9]) search.upsertLocation(id);
  db.prepare("UPDATE locations SET name = 'Umbenannt' WHERE id IN (1, 9)").run();
  db.prepare('DELETE FROM locations WHERE id = 2').run();
  await search.refreshKindsForBook(B, ['location', 'song']);
  assert.deepEqual(imIndex('location', B), [{ id: 1, title: 'Umbenannt' }, { id: 3, title: 'Neu' }]);
  assert.deepEqual(imIndex('location', ANDERES), [{ id: 9, title: 'Fremd' }]);
});

test('grosser Katalog: andere kommen dazwischen, und die Suche findet jederzeit alles', async () => {
  const n = 3000;
  db.transaction(() => { for (let i = 0; i < n; i++) insOrt.run(1000 + i, B, `ort_g${i}`, `Ort ${i}`, 'Beschreibung '.repeat(20), U, T); })();
  await search.refreshKindsForBook(B, ['location']);
  const voll = imIndex('location', B).length;
  assert.ok(voll >= n);
  let luecke = 0, atempausen = 0, laeuft = true;
  const beobachter = (async () => {
    while (laeuft) { atempausen++; if (imIndex('location', B).length < voll) luecke++; await new Promise(r => setImmediate(r)); }
  })();
  await search.refreshKindsForBook(B, ['location']);
  laeuft = false;
  await beobachter;
  assert.equal(luecke, 0);
  assert.ok(atempausen > 5, `nur ${atempausen} Atempausen`);
});
