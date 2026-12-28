// «Das ist mein Stil» schreibt ins Stilprofil (public/js/book/stil-eigenheiten.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { appendEigenheit, hasEigenheit, keepEigenheiten } from '../../public/js/book/stil-eigenheiten.js';

globalThis.window = { dispatchEvent() {}, addEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; }, location: {} };
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const { isOwnStyleTyp } = await import('../../public/js/editor/lektorat/own-style.js');

const require = createRequire(import.meta.url);
const { STYLISTIC_TYPEN } = require('../../routes/jobs/lektorat-filter.js');
const E = { label: 'Satzbau', original: 'Er ging. Er kam.', erklaerung: 'Gleicher Satzanfang.' };

test('Eintrag hängt hinten an, der eigene Text bleibt wörtlich', () => {
  const p = appendEigenheit('Mein Profil.', E);
  assert.ok(p.startsWith('Mein Profil.\n\n'));
  assert.match(p, /- Satzbau: «Er ging\. Er kam\.» \(Gleicher Satzanfang\)$/);
  const zwei = appendEigenheit(p, { ...E, original: 'Sie blieb.' });
  assert.equal(zwei.match(/Eigenheiten aus dem Lektorat/g).length, 1, 'eine Überschrift');
});

test('doppelter Eintrag ändert nichts; lange Stellen werden gekürzt und wiedererkannt', () => {
  const p = appendEigenheit('', E);
  assert.equal(appendEigenheit(p, E), p);
  const lang = 'Wort '.repeat(80).trim();
  const q = appendEigenheit('', { ...E, original: lang });
  assert.ok(q.length < 400);
  assert.ok(hasEigenheit(q, lang));
  assert.ok(!hasEigenheit(q, 'Er ging.'));
});

test('kurze Stelle ist nicht schon als Teil einer längeren festgehalten', () => {
  const p = appendEigenheit('', E);
  assert.ok(!hasEigenheit(p, 'Er kam.'));
  assert.ok(!hasEigenheit(p, ''));
});

test('neu destilliertes Profil behält die festgehaltenen Eigenheiten', () => {
  const alt = appendEigenheit('Alt.', E);
  const neu = keepEigenheiten(alt, 'Neu.');
  assert.ok(neu.startsWith('Neu.'));
  assert.ok(!neu.includes('Alt.'));
  assert.ok(hasEigenheit(neu, E.original));
  assert.equal(keepEigenheiten('Alt.', 'Neu.'), 'Neu.');
});

test('englisches Buch: englische Überschrift, beide Fassungen werden erkannt', () => {
  const p = appendEigenheit('Profile.', E, 'en');
  assert.match(p, /Traits confirmed while editing/);
  assert.ok(hasEigenheit(keepEigenheiten(p, 'New.'), E.original));
});

test('Knopf nur an Stil-Typen, die der Server auch schützt', () => {
  for (const t of STYLISTIC_TYPEN) assert.equal(isOwnStyleTyp(t), t !== 'soziolekt', t);
  for (const t of ['grammatik', 'tempuswechsel', 'perspektivbruch', 'weltfakt', 'unbelegt']) assert.ok(!isOwnStyleTyp(t), t);
});

test('nur die festgehaltene Stelle zählt, nicht Zitiertes in ihr oder in der Begründung', () => {
  const p = appendEigenheit('', { label: 'Wiederholung', original: 'Dann ging er, «ja» sagend, dann kam er.', erklaerung: '«dann» wiederholt sich' });
  assert.ok(!hasEigenheit(p, 'dann'));
  assert.ok(!hasEigenheit(p, 'ja'));
  assert.ok(hasEigenheit(p, 'Dann ging er, «ja» sagend, dann kam er.'));
  // Von Hand ergänzte Zeile ohne unser Format: jedes Zitat darin zählt.
  const hand = `${p}\n- Halbsätze wie «Und dann.» oder «Oder nicht.» sind gewollt`;
  assert.ok(hasEigenheit(hand, 'Oder nicht.'));
  assert.ok(!hasEigenheit(hand, 'dann'));
});
