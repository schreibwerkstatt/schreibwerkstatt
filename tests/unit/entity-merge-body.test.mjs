// Zusammenführen im Browser (book/entity-merge.js): Figuren gehen über die
// Zeilen-ID. Eine neue Komplettanalyse vergibt die fig_id neu — unter der alten
// steht danach eine andere Figur, und die würde sonst gelöscht.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MERGE_KIND_CFG } = await import('../../public/js/book/entity-merge.js');

test('Figur: beide Zeilen-IDs bekannt ⇒ source_id/target_id', () => {
  const rows = { source: { id: 'f1', row_id: 11 }, target: { id: 'f2', row_id: 22 } };
  assert.deepEqual(MERGE_KIND_CFG.figur.body('f1', 'f2', rows), { source_id: 11, target_id: 22 });
});

test('Figur ohne Zeilen-ID ⇒ öffentliche Kennung', () => {
  assert.deepEqual(MERGE_KIND_CFG.figur.body('f1', 'f2', { source: { id: 'f1' }, target: { row_id: 22 } }),
    { source: 'f1', target: 'f2' });
});
