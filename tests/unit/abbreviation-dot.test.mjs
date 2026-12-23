// Abkürzungspunkt oder Satzende: eine Regel für alle Satzzerlegungen ausserhalb
// der stabilisierten Module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isAbbreviationBefore } = await import('../../public/js/shared/abbreviation-dot.js');
const { sentenceRanges } = await import('../../public/js/shared/sentence-split.js');
const { sentenceSpan } = await import('../../public/js/editor/shared/synonym-text.js');
const { _endsSentence } = require('../../lib/embed-chunk.js');
const { splitSentences: ageSplit } = require('../../lib/figure-age/patterns.js');
const { splitSentences: finetuneSplit } = require('../../routes/jobs/finetune-export/lib/text.js');

const dotAfter = (text, before) => text.indexOf(before) + before.length - 1;

test('isAbbreviationBefore: Abkürzung, Initiale, Ordnungszahl, Datum', () => {
  for (const [text, before] of [
    ['Er kam z. B. spät', 'z.'], ['Dr. Meier kam', 'Dr.'], ['Anna K. Berger', 'K.'],
    ['am 3. März', '3.'], ['die 1. Klasse', '1.'], ['zum 100. Geburtstag', '100.'],
    ['am 12.03.1950', '12.'], ['max. 5 Leute', 'max.'], ['vgl. Kap. 3', 'Kap.'],
  ]) assert.equal(isAbbreviationBefore(text, dotAfter(text, before)), true, text);
});

test('isAbbreviationBefore: Satzende nach Zahl ohne Ordinal-Kontext, Jahreszahl, mehrdeutigem Wort', () => {
  for (const [text, before] of [
    ['Sie war damals 17. Dann ging sie.', '17.'], ['Es war 1912. Sie war zwölf.', '1912.'],
    ['Er sprach mit Max. Dann ging er.', 'Max.'], ['Es regnete. Dann', 'regnete.'],
    ['He said no. Then', 'no.'],
  ]) assert.equal(isAbbreviationBefore(text, dotAfter(text, before)), false, text);
});

test('Alle Satzzerlegungen schneiden denselben Text gleich', () => {
  const text = 'Sie war damals 17. Dann zog sie nach St. Gallen, z. B. zum 3. Mal. Er sprach mit Max. Dann ging er.';
  const want = ['Sie war damals 17.', 'Dann zog sie nach St. Gallen, z. B. zum 3. Mal.', 'Er sprach mit Max.', 'Dann ging er.'];
  assert.deepEqual(sentenceRanges(text).map(([a, b]) => text.slice(a, b).trim()), want, 'Stil-Metriken');
  assert.deepEqual(finetuneSplit(text), want, 'Finetune-Export');
  assert.deepEqual(ageSplit(text).map(s => s.text.trim()), want, 'Alters-Scan');
  for (const s of want) {
    const at = text.indexOf(s) + 2;
    assert.equal(sentenceSpan(text, at).text.trim(), s, 'Synonym-Kontext: ' + s);
    const end = text.indexOf(s) + s.length - 1;
    if (end < text.length - 1) assert.equal(_endsSentence(text, end), true, 'Embedding: ' + s);
  }
  assert.equal(_endsSentence(text, dotAfter(text, 'St.')), false);
});
