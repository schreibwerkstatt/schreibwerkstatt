'use strict';
// Lektorat: Ausgabe-Deckel je Teil-Call und zwei defensive Zähl-Helfer.
//
// docs/lektorat.md «Ausgabe-Deckel je Teil-Call» (`lektoratMaxTokens`,
// routes/jobs/lektorat-split.js): 32'000 Tokens + 1 je 2 Zeichen Text, höchstens
// 64'000 (inkl. Denken). Ohne Wert gälte das Modellmaximum, und ein Ausreisser in
// Schleife kostete ein Vielfaches eines Laufs.
//
// lib/lektorat-findings.js#parseFindings: eine korrupte JSON-Spalte darf keine
// Aggregation (Heatmap, Fassungs-Kennzahl) kippen → leeres Array.
// lib/lektorat-metrics.js#checkedWords: Nenner der Fehlerdichte ist die Wortzahl,
// die der Lauf gesehen hat (`page_checks.words`), sonst der Umfang der Fassung.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('lektorat-output-cap');

require('../../db/connection');
require('../../db/migrations');
const { lektoratMaxTokens } = require('../../routes/jobs/lektorat-split');
const { parseFindings } = require('../../lib/lektorat-findings');
const { checkedWords } = require('../../lib/lektorat-metrics');

test('lektoratMaxTokens: Basis 32000 ohne Text', () => {
  assert.equal(lektoratMaxTokens(0), 32000);
});

test('lektoratMaxTokens: +1 Token je 2 Zeichen (aufgerundet)', () => {
  assert.equal(lektoratMaxTokens(2), 32001);
  assert.equal(lektoratMaxTokens(3), 32002);
  assert.equal(lektoratMaxTokens(10000), 37000);
  assert.equal(lektoratMaxTokens(40000), 52000);
});

test('lektoratMaxTokens: Deckel 64000, auch für sehr lange Abschnitte', () => {
  assert.equal(lektoratMaxTokens(64000), 64000);
  assert.equal(lektoratMaxTokens(64002), 64000);
  assert.equal(lektoratMaxTokens(1_000_000), 64000);
});

test('lektoratMaxTokens: ungültige Länge → Basis, nie NaN oder das Modellmaximum', () => {
  for (const v of [undefined, null, NaN, -5, Infinity]) {
    assert.equal(lektoratMaxTokens(v), 32000, String(v));
  }
});

test('parseFindings: Array-JSON → Array', () => {
  assert.deepEqual(parseFindings('[{"typ":"stil","original":"a"}]'), [{ typ: 'stil', original: 'a' }]);
  assert.deepEqual(parseFindings('[]'), []);
});

test('parseFindings: leer, kaputt oder kein Array → [] (kein Wurf)', () => {
  for (const v of [null, undefined, '', '{', 'not json', '{"fehler":[]}', '42', 'null', '"text"']) {
    assert.deepEqual(parseFindings(v), [], String(v));
  }
});

test('checkedWords: Wortzahl des Laufs schlägt den Fallback — auch 0', () => {
  assert.equal(checkedWords({ words: 400 }, 1000), 400);
  assert.equal(checkedWords({ words: 0 }, 1000), 0, 'ein leerer geprüfter Stand ist 0 Wörter, nicht der Fassungsumfang');
});

test('checkedWords: ohne Wortzahl am Lauf (Altläufe) → Fallback, sonst 0', () => {
  assert.equal(checkedWords({ words: null }, 300), 300);
  assert.equal(checkedWords({}, 300), 300);
  assert.equal(checkedWords(null, 300), 300);
  assert.equal(checkedWords({ words: NaN }, 300), 300);
  assert.equal(checkedWords({ words: null }, undefined), 0);
  assert.equal(checkedWords({ words: null }, 'x'), 0);
});
