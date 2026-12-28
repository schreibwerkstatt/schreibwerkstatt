// Plot-Werkstatt, Reiter «Verknüpfungen»: Anordnung im Akt nach Ursache und Folge
// (links-steps.js) und Ablagestelle neben einer Karte (links-pick.js#nearestCard).
import test from 'node:test';
import assert from 'node:assert/strict';
import { beatSteps, placeCell } from '../../public/js/book/plot/links-steps.js';
import { nearestCard } from '../../public/js/book/plot/links-pick.js';

let nextId = 1;
const rel = (from, to, typ = 'fuehrt-zu') => ({ id: nextId++, from_beat_id: from, to_beat_id: to, typ });
const beats = (...ids) => ids.map(id => ({ id }));
const stepsOf = (list, rels) => Object.fromEntries(beatSteps(list, rels).steps);

test('jede Folge steht rechts ihrer Ursachen, auch gegen die Board-Reihenfolge', () => {
  const rels = [rel(3, 1), rel(1, 2), rel(3, 2)];
  assert.deepEqual(stepsOf(beats(1, 2, 3), rels), { 3: 0, 1: 1, 2: 2 });
  assert.equal(beatSteps(beats(1, 2, 3), rels).count, 3);
});

test('«zahlt ein auf» zählt umgekehrt, «spiegelt» ordnet nicht', () => {
  assert.deepEqual(stepsOf(beats(1, 2), [rel(2, 1, 'zahlt-ein')]), { 1: 0, 2: 1 });
  assert.deepEqual(stepsOf(beats(1, 2), [rel(1, 2, 'spiegelt')]), { 1: 0, 2: 0 });
});

test('Beat ohne Ursache rückt vor seine Folge, mit Folge erst im nächsten Akt ans Ende', () => {
  // 1→2→3; 4 führt nur zu 3; 5 nur zu einem Beat ausserhalb des Akts.
  assert.deepEqual(stepsOf(beats(1, 2, 3, 4, 5), [rel(1, 2), rel(2, 3), rel(4, 3), rel(5, 99)]),
    { 1: 0, 2: 1, 3: 2, 4: 1, 5: 2 });
});

test('Kreis: endet, und der im Board frühere Beat steht vorn', () => {
  assert.deepEqual(stepsOf(beats(1, 2), [rel(1, 2), rel(2, 1)]), { 1: 0, 2: 1 });
});

test('placeCell: Kette auf einer Höhe, Gleichzeitiges übereinander, Unverknüpftes füllt darunter auf', () => {
  const list = beats(1, 2, 3, 4, 5, 6);
  const rels = [rel(1, 2), rel(1, 3)];
  const places = placeCell(list, beatSteps(list, rels), rels, new Set([1, 2, 3]));
  assert.deepEqual(places.map(p => [p.beat.id, p.col, p.line]),
    [[1, 1, 1], [2, 2, 1], [3, 2, 2], [4, 1, 3], [5, 2, 3], [6, 1, 4]]);
});

test('ohne Verknüpfungen eine Spalte in Board-Reihenfolge', () => {
  const list = beats(7, 5);
  assert.deepEqual(placeCell(list, beatSteps(list, []), [], new Set()).map(p => [p.beat.id, p.col, p.line]), [[7, 1, 1], [5, 1, 2]]);
  assert.deepEqual(beatSteps([], []).count, 1);
});

test('nearestCard: rechts und unterhalb danach, links und oberhalb davor', () => {
  const cards = [{ x: 0, y: 0, w: 100, h: 40 }, { x: 160, y: 0, w: 100, h: 40 }];
  assert.deepEqual(nearestCard(cards, 110, 5), { index: 0, after: true });
  assert.deepEqual(nearestCard(cards, 150, 35), { index: 1, after: false });
  assert.deepEqual(nearestCard(cards, 50, 60), { index: 0, after: true });
  assert.deepEqual(nearestCard(cards, 200, -10), { index: 1, after: false });
  assert.equal(nearestCard([], 0, 0), null);
});
