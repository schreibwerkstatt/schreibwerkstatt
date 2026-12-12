'use strict';
// Veraltet-Signal des Ideen-Boards: «Abschnitt seit der Idee stark umgeschrieben»
// (lib/ideen-rewritten.js) und der geteilte Wortvergleich (lib/word-diff.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { changedWordCount, wordBag, bagSize } = require('../../lib/word-diff');
const { isRewritten, REWRITE_MIN_WORDS } = require('../../lib/ideen-rewritten');

const words = (n, w = 'wort') => Array.from({ length: n }, (_, i) => `${w}${i}`).join(' ');

test('word-diff: Multimenge, Gross/Klein egal', () => {
  assert.equal(changedWordCount('a b c', 'A B C'), 0);
  assert.equal(changedWordCount('a b c', 'a b d'), 2);
  assert.equal(bagSize(wordBag('x x y')), 3);
});

test('isRewritten: leerer Abschnitt, seither geschrieben → umgeschrieben', () => {
  assert.equal(isRewritten('', words(REWRITE_MIN_WORDS)), true);
});

test('isRewritten: unter der Wortschwelle nie', () => {
  assert.equal(isRewritten('', words(REWRITE_MIN_WORDS - 1)), false);
});

test('isRewritten: langer Abschnitt, kleiner Anteil geändert → nicht umgeschrieben', () => {
  const base = words(1000);
  const after = `${base} ${words(100, 'neu')}`; // 100 von 1000 = 10 %
  assert.equal(isRewritten(base, after), false);
});

test('isRewritten: ab einem Fünftel des alten Umfangs → umgeschrieben', () => {
  const base = words(200);
  assert.equal(isRewritten(base, `${base} ${words(40, 'neu')}`), true);   // 40/200 = 20 %
  assert.equal(isRewritten(base, `${base} ${words(39, 'neu')}`), false);  // unter Wortschwelle
});
