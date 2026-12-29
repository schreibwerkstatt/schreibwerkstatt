// Suchkarte: Stellen desselben Eintrags stehen in einer Karte am Platz der besten
// Stelle, die Inhaltsangabe einmal je Eintrag (docs/semantic-search.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupHits } from '../../public/js/cards/search-hit.js';

test('Stellen desselben Eintrags bilden eine Gruppe am Platz der besten', () => {
  const hits = [
    { kind: 'research', entity_id: 28, chunk_ix: 2 },
    { kind: 'page', entity_id: 7, chunk_ix: 0 },
    { kind: 'research', entity_id: 28, chunk_ix: 0 },
  ];
  const out = groupHits(hits);
  assert.deepEqual(out.map(g => g.key), ['research:28', 'page:7']);
  assert.deepEqual(out[0].passages.map(h => h.chunk_ix), [2, 0]);
  assert.equal(out[0].passages[0], hits[0], 'dieselben Objekte, keine Kopien (Daumen schreiben daran)');
});

test('gleiche ID, andere Art bleibt getrennt', () => {
  assert.equal(groupHits([{ kind: 'page', entity_id: 7 }, { kind: 'scene', entity_id: 7 }]).length, 2);
});

test('Inhaltsangabe steht einmal an der Gruppe, auch wenn erst die zweite Stelle sie trägt', () => {
  const [g] = groupHits([
    { kind: 'page', entity_id: 7, chunk_ix: 0 },
    { kind: 'page', entity_id: 7, chunk_ix: 3, inhalt: 'A', inhaltStale: true },
    { kind: 'page', entity_id: 7, chunk_ix: 6, inhalt: 'A', inhaltStale: true },
  ]);
  assert.equal(g.inhalt, 'A');
  assert.equal(g.inhaltStale, true);
});

test('ohne Treffer keine Gruppen', () => {
  assert.deepEqual(groupHits([]), []);
  assert.deepEqual(groupHits(null), []);
});
