// Weltfakten-Karte: innerhalb einer Kategorie stehen die Fakten zum selben Subjekt
// beisammen (cards/world-facts-card.js#nachSubjekt), auch wenn ein späterer Lauf
// sie hinten angehängt hat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nachSubjekt } from '../../public/js/cards/world-facts-card.js';

const f = (id, subjekt) => ({ id, subjekt });
const ids = (l) => nachSubjekt(l).map(x => x.id);

test('gleiches Subjekt beisammen, Subjekte in der Reihenfolge des ersten Fakts', () => {
  assert.deepEqual(ids([f(1, 'Tom'), f(2, 'Lotte'), f(3, 'Tom'), f(4, ' lotte ')]), [1, 3, 2, 4]);
});

test('Fakten ohne Subjekt stehen am Schluss, die Eingabe bleibt unverändert', () => {
  const l = [f(1, ''), f(2, 'Tom'), f(3, null), f(4, 'Tom')];
  assert.deepEqual(ids(l), [2, 4, 1, 3]);
  assert.deepEqual(l.map(x => x.id), [1, 2, 3, 4]);
});
