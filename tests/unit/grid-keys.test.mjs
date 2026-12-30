// Pfeiltasten in den Matrizen der Buchübersicht (cards/grid-keys.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextGridTarget, ensureGridTabstop } from '../../public/js/cards/grid-keys.js';

const rows = [
  [{ col: 0, el: 'a0' }, { col: 2, el: 'a2' }],
  [],
  [{ col: 0, el: 'c0' }, { col: 1, el: 'c1' }, { col: 4, el: 'c4' }],
];
const go = (r, col, key) => nextGridTarget(rows, r, col, key)?.el ?? null;

test('links/rechts springt über leere Zellen, am Rand bleibt der Fokus', () => {
  assert.equal(go(0, 0, 'ArrowRight'), 'a2');
  assert.equal(go(0, 2, 'ArrowRight'), null);
  assert.equal(go(2, 1, 'ArrowLeft'), 'c0');
});

test('auf/ab überspringt Zeilen ohne Ziel und nimmt das nächstgelegene', () => {
  assert.equal(go(0, 2, 'ArrowDown'), 'c1');
  assert.equal(go(2, 4, 'ArrowUp'), 'a2');
  assert.equal(go(0, 0, 'ArrowUp'), null);
});

test('Pos1/Ende', () => {
  assert.equal(go(2, 1, 'Home'), 'c0');
  assert.equal(go(2, 1, 'End'), 'c4');
});

test('ensureGridTabstop: nach einem Reload ohne Tabstopp bekommt das erste Ziel ihn, sonst bleibt alles', () => {
  const table = (idx) => { const els = idx.map(tabIndex => ({ tabIndex })); return { els, querySelectorAll: () => els }; };
  const leer = table([-1, -1, -1]);
  ensureGridTabstop(leer);
  assert.deepEqual(leer.els.map(e => e.tabIndex), [0, -1, -1]);
  const steht = table([-1, 0, -1]);
  ensureGridTabstop(steht);
  assert.deepEqual(steht.els.map(e => e.tabIndex), [-1, 0, -1]);
  ensureGridTabstop(table([]));
  ensureGridTabstop(null);
});
