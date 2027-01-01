// Unit-Test fuer lib/languagetool-filter.js (pure, kein DB-Zugriff): Woerterbuch,
// Buchnamen, abgeschaltete Regeln.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { filterMatches, buildNameSet, compoundRests } = require('../../lib/languagetool-filter.js');
const { buildDictionary } = require('../../lib/dictionary-forms.js');

function mk(word, { rule = 'GERMAN_SPELLER_RULE', cat = 'TYPOS' } = {}) {
  return {
    offset: 4, length: word.length,
    rule: { id: rule, category: { id: cat } },
    context: { text: `Das ${word} ist seltsam.`, offset: 4, length: word.length },
  };
}
const words = (ms) => ms.map(m => m.context.text.substr(m.context.offset, m.context.length));

test('ohne Filterquellen: unveraendert', () => {
  const ms = [mk('Foo')];
  assert.deepEqual(filterMatches(ms, {}), ms);
  assert.deepEqual(filterMatches(ms), ms);
});

test('Woerterbuch: case-insensitive, nur gegen Rechtschreib-Treffer', () => {
  const ms = [mk('Hugo'), mk('Otto'), mk('hugo', { rule: 'DE_CASE', cat: 'CASING' })];
  assert.deepEqual(words(filterMatches(ms, { dict: buildDictionary(['hugo']) })), ['Otto', 'hugo']);
});

test('Woerterbuch: NFC und NFD gelten als dasselbe Wort', () => {
  const nfd = 'Säliwald'.normalize('NFD');
  const ms = [mk('Säliwald'), mk(nfd + 's')];
  assert.deepEqual(filterMatches(ms, { dict: buildDictionary([nfd]) }), []);
  assert.deepEqual(filterMatches([mk(nfd)], { dict: buildDictionary(['Säliwald']) }), []);
});

test('Buchnamen: Einzelwoerter, Kurzname, Genitiv — nur gegen Rechtschreib-Treffer', () => {
  const names = buildNameSet(['Anna-Lena Brest', 'Hans', '  ', '«Die Au»']);
  assert.deepEqual([...names].sort(), ['anna-lena', 'au', 'brest', 'die', 'hans']);
  const ms = [mk('Anna-Lenas'), mk('Brest'), mk('Hans\''), mk('Hansi'), mk('Brest', { rule: 'DE_AGREEMENT', cat: 'GRAMMAR' })];
  assert.deepEqual(words(filterMatches(ms, { names })), ['Hansi', 'Brest']);
});

test('abgeschaltete Regeln', () => {
  const ms = [mk('Foo'), mk('Bar', { rule: 'WHITESPACE_RULE', cat: 'TYPOGRAPHY' })];
  assert.deepEqual(words(filterMatches(ms, { rules: new Set(['WHITESPACE_RULE']) })), ['Foo']);
});

test('Treffer ohne context bleibt stehen', () => {
  const ms = [{ rule: { id: 'X' } }];
  assert.deepEqual(filterMatches(ms, { dict: buildDictionary(['foo']) }), ms);
});

test('Woerterbuch-Genitiv: nur fuer grossgeschriebene Eintraege (Nomen)', () => {
  const dict = buildDictionary(['Riggenbach', 'Säliwald', 'Niklaus', 'schnachte']);
  const ms = [mk('Riggenbachs'), mk('Säliwaldes'), mk('Niklaus\''), mk('schnachtes'), mk('Riggenbachn')];
  assert.deepEqual(words(filterMatches(ms, { dict })), ['schnachtes', 'Riggenbachn']);
});

test('Bindestrich: Rest-Teile einer Zusammensetzung mit Woerterbuch-Teil', () => {
  const dict = buildDictionary(['Chilbi', 'DRAM']);
  const names = buildNameSet(['Riggenbach']);
  const ms = [mk('Chilbi-Zelt'), mk('Chilbi-Zeltt'), mk('Zelt-Chilbis'), mk('Foo-Bar'),
    mk('Riggenbach-Haus'), mk('DRAM-Markt', { rule: 'DE_CASE', cat: 'CASING' })];
  assert.deepEqual([...compoundRests(ms, { dict, names })].sort(), ['Haus', 'Zelt', 'Zeltt']);
});

test('Bindestrich: faellt nur, wenn LT jeden Rest-Teil akzeptiert', () => {
  const dict = buildDictionary(['Chilbi']);
  const ms = [mk('Chilbi-Zelt'), mk('Chilbi-Zeltt'), mk('Zelt-Chilbis'), mk('Chilbi-Zelt-Abend')];
  // ohne Nachpruefung bleibt alles stehen, was einen Rest hat
  assert.deepEqual(words(filterMatches(ms, { dict })), ['Chilbi-Zelt', 'Chilbi-Zeltt', 'Zelt-Chilbis', 'Chilbi-Zelt-Abend']);
  const okParts = new Set(['Zelt']);
  assert.deepEqual(words(filterMatches(ms, { dict, okParts })), ['Chilbi-Zeltt', 'Chilbi-Zelt-Abend']);
  // Zusammensetzung nur aus Woerterbuch-Teilen faellt ohne Nachpruefung
  assert.deepEqual(filterMatches([mk('Chilbi-Chilbi')], { dict }), []);
});

test('Schweizer Text: Treffer, dessen Vorschlaege nur das Wort selbst wiederholen, faellt weg', () => {
  // LT macht in de-CH aus «Füßen» wieder «Füssen» (Regel FUSS_FUESSEN).
  const hit = (word, ...repl) => ({
    ...mk(word, { rule: 'FUSS_FUESSEN', cat: 'CONFUSED_WORDS' }),
    replacements: repl.map(value => ({ value })),
  });
  const ms = [hit('Füssen', 'Füssen'), hit('Beine', 'Beine', 'Bein'), hit('haus', 'Haus'), hit('Ohne'), mk('Fehlt')];
  assert.deepEqual(words(filterMatches(ms, { swiss: true })), ['Beine', 'haus', 'Ohne', 'Fehlt']);
  assert.deepEqual(filterMatches(ms, { swiss: false }), ms, 'andere Sprachen unveraendert');
});
