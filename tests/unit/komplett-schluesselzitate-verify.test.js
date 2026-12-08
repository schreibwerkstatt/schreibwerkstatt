'use strict';
// Schlüsselzitate der Figuren (Komplettanalyse Phase 2) gegen den Buchtext prüfen:
// der Prompt verlangt wörtliche Sätze, Qwen3.8-27B (lokal) wie gelegentlich auch Claude
// liefern Paraphrasen oder erfundene Sätze. Die Figurenkarte zeigt sie als Zitat an —
// ein erfundenes ist dort schädlicher als ein fehlendes. Abgleich über lib/quote-verify.js
// (tolerant bei Anführungs-/Strichformen und Whitespace, streng beim Wortlaut).
const test = require('node:test');
const assert = require('node:assert/strict');
const { verifySchluesselzitate } = require('../../routes/jobs/komplett/figuren-merge');

const BOOK = '### Kapitel 1\nAnna lachte. „Ich gehe nie wieder zurück“, sagte sie leise.\nDer Hund schlief.';

test('verifySchluesselzitate: wörtliche bleiben (auch mit anderen Anführungszeichen), erfundene fallen', () => {
  const figuren = [{
    name: 'Anna',
    schluesselzitate: ['"Ich gehe nie wieder zurück", sagte sie leise.', 'Ich werde niemals zurückkehren.', ''],
  }, { name: 'Hund' }];
  const dropped = verifySchluesselzitate(figuren, BOOK);
  assert.equal(dropped, 2);
  assert.deepEqual(figuren[0].schluesselzitate, ['"Ich gehe nie wieder zurück", sagte sie leise.']);
  assert.equal(figuren[1].schluesselzitate, undefined);
});

test('verifySchluesselzitate: ohne Buchtext bleibt alles stehen', () => {
  const figuren = [{ name: 'Anna', schluesselzitate: ['Irgendwas.'] }];
  assert.equal(verifySchluesselzitate(figuren, ''), 0);
  assert.deepEqual(figuren[0].schluesselzitate, ['Irgendwas.']);
});
