// Verlaufslinie der Autorenprofil-Tabelle (public/js/cards/autorenprofil-spark.js).
//
// Gegenstand: jeder Punkt steht unter SEINER Buchspalte. Ein fehlender Messwert
// ist eine Lücke in der Linie — kein Grund, die übrigen Punkte über die Breite
// neu zu verteilen (dann stünde der Knick unter dem falschen Buch).

import test from 'node:test';
import assert from 'node:assert/strict';
import { sparkPath, SPARK } from '../../public/js/cards/autorenprofil-spark.js';

const xs = (d) => [...d.matchAll(/[ML]\s*([\d.]+),/g)].map(m => Number(m[1]));

test('ohne Lücke: ein Zug, x gleichmässig über alle Bücher', () => {
  const d = sparkPath([1, 2, 3]);
  assert.equal((d.match(/M/g) || []).length, 1);
  assert.deepEqual(xs(d), [SPARK.pad, SPARK.w / 2, SPARK.w - SPARK.pad]);
});

test('fehlender Wert am Ende: die übrigen behalten ihre Spalte', () => {
  // [1, 2, –]: der zweite Wert gehört in die Mitte, nicht an den rechten Rand.
  assert.deepEqual(xs(sparkPath([1, 2, null])), [SPARK.pad, SPARK.w / 2]);
});

test('fehlender Wert in der Mitte: Lücke statt durchgezogener Linie', () => {
  const d = sparkPath([1, null, 3]);
  assert.equal((d.match(/M/g) || []).length, 2, 'zwei Teilstücke');
  assert.deepEqual(xs(d), [SPARK.pad, SPARK.w - SPARK.pad]);
});

test('weniger als zwei Werte: keine Linie', () => {
  assert.equal(sparkPath([1]), '');
  assert.equal(sparkPath([null, 2, null]), '');
  assert.equal(sparkPath([]), '');
});

test('Mindestspanne: Rundungsunterschiede bleiben nahezu flach', () => {
  const ys = [...sparkPath([0.459, 0.4591]).matchAll(/,([\d.]+)/g)].map(m => Number(m[1]));
  assert.ok(Math.abs(ys[0] - ys[1]) < 0.1, `flach erwartet, war ${ys}`);
});
