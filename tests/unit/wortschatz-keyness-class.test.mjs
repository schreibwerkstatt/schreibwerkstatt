// Färbung der Keyness-Spalte (public/js/book/wortschatz.js#wsKeynessClass).
// G² ist ab 3,84 auf dem 5-%-Niveau signifikant (χ², 1 Freiheitsgrad) — in
// BEIDE Richtungen dieselbe Schwelle. Darunter ist ein Wert Rauschen und darf
// weder als „auffällig häufig" noch als „gemieden" gefärbt sein.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { wortschatzMethods } from '../../public/js/book/wortschatz.js';

const cls = (v) => wortschatzMethods.wsKeynessClass(v);

test('unter der Signifikanzschwelle: gedämpft, in beide Richtungen', () => {
  assert.equal(cls(2), 'wortschatz-keyness--weak');
  assert.equal(cls(-0.4), 'wortschatz-keyness--weak');
  assert.equal(cls(-3.83), 'wortschatz-keyness--weak');
});

test('ab der Schwelle: häufig bzw. gemieden, stark ab 15', () => {
  assert.equal(cls(3.84), 'wortschatz-keyness--mid');
  assert.equal(cls(15), 'wortschatz-keyness--high');
  assert.equal(cls(-3.84), 'wortschatz-keyness--neg');
  assert.equal(cls(-40), 'wortschatz-keyness--neg');
});

test('null und 0 ohne Klasse', () => {
  assert.equal(cls(null), '');
  assert.equal(cls(0), '');
});
