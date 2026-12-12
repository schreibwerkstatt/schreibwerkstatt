// Suchkarte «Sinngemäss»: die Inhaltsangabe steht nur beim ersten Treffer eines
// Abschnitts, sonst trügen mehrere Stellen desselben Abschnitts dieselbe Angabe
// untereinander (docs/inhaltsangaben.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstSummaryPerPage } from '../../public/js/cards/search-hit.js';

test('zweiter Treffer desselben Abschnitts verliert inhalt + inhaltStale', () => {
  const hits = [
    { kind: 'page', entity_id: 7, chunk_ix: 0, inhalt: 'A', inhaltStale: true },
    { kind: 'page', entity_id: 8, chunk_ix: 0, inhalt: 'B' },
    { kind: 'page', entity_id: 7, chunk_ix: 3, inhalt: 'A', inhaltStale: true },
  ];
  const out = firstSummaryPerPage(hits);
  assert.equal(out[0].inhalt, 'A');
  assert.equal(out[0].inhaltStale, true);
  assert.equal(out[1].inhalt, 'B');
  assert.equal('inhalt' in out[2], false);
  assert.equal('inhaltStale' in out[2], false);
  assert.equal(out[2].chunk_ix, 3);
});

test('andere Arten und Treffer ohne Angabe bleiben unverändert', () => {
  const scene = { kind: 'scene', entity_id: 7, inhalt: 'X' };
  const bare = { kind: 'page', entity_id: 9 };
  const out = firstSummaryPerPage([scene, { ...scene }, bare]);
  assert.equal(out[1].inhalt, 'X');
  assert.equal(out[2], bare);
});

test('Treffer ohne Angabe verbraucht den Abschnitt nicht', () => {
  const out = firstSummaryPerPage([
    { kind: 'page', entity_id: 7 },
    { kind: 'page', entity_id: 7, inhalt: 'A' },
  ]);
  assert.equal(out[1].inhalt, 'A');
});
