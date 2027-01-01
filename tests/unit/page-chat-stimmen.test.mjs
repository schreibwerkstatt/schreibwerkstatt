// Abschnitts-Chat: Belege für die Figurenstimme (Sprecherzuordnung, Wörter, Prompt-Block).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildPageChatStimmenLines } from '../../public/js/prompts/page-chat-kontext.js';

const require = createRequire(import.meta.url);
const { redeVon, typischeWoerter } = require('../../routes/jobs/chat/page-chat-stimmen.js');
const { nameMatcher } = require('../../lib/figure-name-patterns.js');
const tom = nameMatcher(['Tom']);
const lea = nameMatcher(['Lea']);

test('nur Rede, deren Begleitsatz genau diese Figur nennt', () => {
  const rede = (t) => redeVon(t, tom, [lea]);
  assert.deepEqual(rede('«Das habe ich dir gestern gesagt», brummte Tom.'), ['Das habe ich dir gestern gesagt']);
  for (const fremd of [
    '«Das habe ich dir gestern gesagt», fragte ich Tom.',
    '«Das habe ich dir gestern gesagt», sagte Lea zu Tom.',
    '«Das habe ich dir gestern gesagt.» Tom schwieg.',
    '«Das habe ich dir gestern gesagt», sagte sie. Tom schwieg.',
    '«Ja», sagte Tom.',
  ]) assert.deepEqual(rede(fremd), [], fremd);
});

test('typische Wörter: zitierte Einzelwörter, ohne Dubletten und Wortfolgen', () => {
  assert.deepEqual(typischeWoerter('Altmodisch: «Alsdann», „alsdann“, «Obgleich …», «na gut denn», «Ui»'), ['Alsdann', 'Obgleich']);
  assert.deepEqual(typischeWoerter(null), []);
});

test('Prompt-Block: Häufigkeit und Sätze, leer ohne Figuren', () => {
  const txt = buildPageChatStimmenLines({ abschnitte: 40, figuren: [{ name: 'Tom', woerter: [{ wort: 'Alsdann', n: 2 }], saetze: ['Lass das.'] }] }).join('\n');
  assert.ok(txt.includes('«Alsdann» in 2 von 40 Abschnitten'));
  assert.ok(txt.includes('Sagt im Buch: «Lass das.»'));
  assert.deepEqual(buildPageChatStimmenLines(null), []);
  assert.deepEqual(buildPageChatStimmenLines({ abschnitte: 3, figuren: [] }), []);
});
