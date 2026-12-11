import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redundanzMethods } from '../../public/js/book/redundanz.js';

test('Negatives Redundanz-Feedback ignoriert das geklickte, nicht das erste gleichlautende Paar', async () => {
  const first = { a_id: 1, b_id: 2, feedback: { task: 'redundancy', targetHash: 'gleich' } };
  const second = { a_id: 3, b_id: 4, feedback: { task: 'redundancy', targetHash: 'gleich' } };
  const dismissed = [];
  const ctx = {
    redundanzResult: { pairs: [first, second], figures: { pairs: [] } },
    dismissRedundanzPair(kind, pair) { dismissed.push({ kind, pair }); },
  };
  await redundanzMethods.onSemanticFeedbackChanged.call(ctx, {
    detail: { label: -1, feedback: second.feedback },
  });
  assert.equal(dismissed.length, 1);
  assert.equal(dismissed[0].kind, 'page');
  assert.equal(dismissed[0].pair, second);
});
