import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { firstRelevantRank, recallAt, summarize, hitPageId } = require('../../eval/retrieval/metrics.js');

test('hitPageId: nur page und summary tragen einen Abschnitt', () => {
  assert.equal(hitPageId({ kind: 'page', entity_id: 7 }), 7);
  assert.equal(hitPageId({ kind: 'summary', entity_id: 7 }), 7);
  assert.equal(hitPageId({ kind: 'figure', entity_id: 7 }), null);
});

test('firstRelevantRank zählt fremde Kinds als belegte Plätze mit', () => {
  const hits = [{ kind: 'figure', entity_id: 5 }, { kind: 'page', entity_id: 9 }, { kind: 'summary', entity_id: 5 }];
  assert.equal(firstRelevantRank(hits, [5]), 3);
  assert.equal(firstRelevantRank(hits, [9, 5]), 2);
  assert.equal(firstRelevantRank(hits, [1]), null);
});

test('recallAt: jeder erwartete Abschnitt zählt einmal', () => {
  const hits = [{ kind: 'page', entity_id: 1 }, { kind: 'summary', entity_id: 1 }, { kind: 'page', entity_id: 2 }];
  assert.equal(recallAt(hits, [1, 2], 2), 0.5);
  assert.equal(recallAt(hits, [1, 2], 3), 1);
});

test('summarize: hit@k und MRR, verfehlte zählen 0', () => {
  const s = summarize([1, 4, null, 2]);
  assert.equal(s['hit@1'], 0.25);
  assert.equal(s['hit@5'], 0.75);
  assert.equal(s.missed, 1);
  assert.ok(Math.abs(s.mrr - (1 + 0.25 + 0 + 0.5) / 4) < 1e-9);
});
