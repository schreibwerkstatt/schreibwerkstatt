// Sidebar-Suche im Seitenbaum (tree/search.js): Treffer-Kopien, Kapitelname
// nimmt den Unterbaum mit, Vorfahren erscheinen, Akzente/ß zaehlen nicht.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { treeSearchMethods, searchFold } from '../../public/js/book/tree/search.js';

const tree = [
  { id: 'solo-1', solo: true, name: 'Vorwort', depth: 1, parent_id: null, pages: [{ id: 1, name: 'Vorwort' }] },
  { id: 10, name: 'Teil Eins', depth: 1, parent_id: null, pages: [] },
  { id: 11, name: 'Ankunft', depth: 2, parent_id: 10, pages: [{ id: 2, name: 'Zürich' }, { id: 3, name: 'Bahnhof' }] },
  { id: 20, name: 'Teil Zwei', depth: 1, parent_id: null, pages: [{ id: 4, name: 'Die Straße' }] },
];

const search = (q, rev = 0) => treeSearchMethods._searchTree.call({ pageSearch: q, _treeRev: rev }, tree);

test('searchFold: Akzente, Grossschreibung und ß', () => {
  assert.equal(searchFold('Zürich'), 'zurich');
  assert.equal(searchFold('STRASSE'), 'strasse');
  assert.equal(searchFold('Straße'), 'strasse');
});

test('Abschnittstreffer ohne Akzent, Vorfahren mit leerem Filter', () => {
  const r = search('zurich');
  assert.deepEqual(r.map(i => i.id), [10, 11]);
  assert.deepEqual(r[0].pages, []);
  assert.deepEqual(r[1].pages.map(p => p.id), [2]);
  assert.ok(r.every(i => i.open));
});

test('ss findet ß', () => {
  assert.deepEqual(search('strasse').map(i => i.id), [20]);
});

test('Kapitelname nimmt den ganzen Unterbaum mit', () => {
  const r = search('teil eins');
  assert.deepEqual(r.map(i => i.id), [10, 11]);
  assert.equal(r[1].pages.length, 2);
});

test('Memo: gleiche Anfrage liefert dieselbe Kopie, neue Revision eine neue', () => {
  const a = search('bahnhof', 5);
  assert.equal(search('bahnhof', 5), a);
  assert.notEqual(search('bahnhof', 6), a);
});
