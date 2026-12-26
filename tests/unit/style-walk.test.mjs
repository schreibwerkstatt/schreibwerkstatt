// Reihenfolge und Ziel beim Durchgehen der Stilmarken (editor/notebook/style-walk.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkOrder, walkStep } from '../../public/js/editor/notebook/style-walk.js';

const m = (kind, start) => ({ kind, hit: { start } });
const marks = [m('repeat', 40), m('filler', 0), m('long', 0), m('weak', 20)];

test('walkOrder: Leserichtung, langer Satz vor der Wort-Marke an seinem Anfang, Filter je Kategorie', () => {
  assert.deepEqual(walkOrder(marks).map(x => x.kind), ['long', 'filler', 'weak', 'repeat']);
  assert.deepEqual(walkOrder(marks, 'weak').map(x => x.kind), ['weak']);
  assert.equal(marks[0].kind, 'repeat', 'Eingabe bleibt unverändert');
});

test('walkStep: vor, zurück, am Ende von vorn', () => {
  const list = walkOrder(marks);
  assert.equal(walkStep(list, list[0], 1), 1, 'gleicher Anfang: die Wort-Marke wird nicht übersprungen');
  assert.equal(walkStep(list, list[3], 1), 0);
  assert.equal(walkStep(list, list[2], -1), 1);
  assert.equal(walkStep(list, list[0], -1), 3);
  assert.equal(walkStep([], list[0], 1), -1);
});

test('walkStep: Ausgangsmarke ist verschwunden (ignoriertes Wort)', () => {
  const list = walkOrder(marks, 'all').filter(x => x.kind !== 'weak');
  assert.equal(list[walkStep(list, m('weak', 20), 1)].kind, 'repeat');
  assert.equal(list[walkStep(list, m('weak', 20), -1)].kind, 'filler');
});
