// Kandidaten der Synonymsuche aus dem Thesaurus (lib/synonym-list.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { thesaurusCandidates, CANDIDATES_MAX } = createRequire(import.meta.url)('../../lib/synonym-list.js');

test('thesaurusCandidates: nur einzelne Wörter, reihum aus jeder Bedeutungsgruppe, ohne Doppel', () => {
  const list = [
    { wort: 'umgehen', gruppe: 0 }, { wort: 'einen Bogen machen', gruppe: 0 }, { wort: 'scheuen', gruppe: 0 },
    { wort: 'ächten', gruppe: 1 }, { wort: 'neo-', gruppe: 1 }, { wort: 'Umgehen', gruppe: 2 },
  ];
  assert.deepEqual(thesaurusCandidates(list), ['umgehen', 'ächten', 'scheuen']);
});

test('thesaurusCandidates: Deckel lässt jede Bedeutung zu Wort kommen', () => {
  const list = [];
  for (let g = 0; g < 30; g++) for (let i = 0; i < 8; i++) list.push({ wort: `g${g}w${i}`, gruppe: g });
  const out = thesaurusCandidates(list);
  assert.equal(out.length, CANDIDATES_MAX);
  assert.equal(new Set(out.map(w => w.split('w')[0])).size, 30);
});

test('thesaurusCandidates: leer oder kaputt → leer', () => {
  assert.deepEqual(thesaurusCandidates(null), []);
  assert.deepEqual(thesaurusCandidates([{ hinweis: 'x' }]), []);
});
