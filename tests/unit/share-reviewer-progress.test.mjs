// Lesestand eines Reviewers in der Karte «Geteilte Links».
import test from 'node:test';
import assert from 'node:assert/strict';
import { shareStatsMethods } from '../../public/js/cards/share-links-stats.js';

globalThis.window = { __app: { t: (k, p) => `${k}:${p.pct}:${p.chapter}:${p.when}`, formatRelativeShort: () => 'gestern' } };
const f = (r) => shareStatsMethods.reviewerProgress(r);

test('Marker vor Stelle, Kapitelname nur wenn vorhanden', () => {
  assert.equal(f({ marker: { pct: 30, at: 'x', chapter_name: 'Drei' }, position: { pct: 42, at: 'x', chapter_name: null } }),
    'share.review.progressMarkChapter:30:Drei:gestern, share.review.progressPos:42::gestern');
});
test('ohne Stand oder nach dem Abschluss leer', () => {
  assert.equal(f({ marker: null, position: null }), '');
  assert.equal(f({ done: true, position: { pct: 42, at: 'x' } }), '');
});
