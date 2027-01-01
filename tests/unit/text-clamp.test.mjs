import test from 'node:test';
import assert from 'node:assert/strict';
import { clampNeeded, measureClamp } from '../../public/js/utils/text-clamp.js';

test('gekappt wird erst, wenn mindestens drei Zeilen verschwinden', () => {
  assert.equal(clampNeeded(10 * 20, 20, 10), false);
  assert.equal(clampNeeded(12 * 20, 20, 10), false);
  assert.equal(clampNeeded(13 * 20, 20, 10), true);
  assert.equal(clampNeeded(6 * 20, 20, 4), false);
  assert.equal(clampNeeded(7 * 20, 20, 4), true);
});

test('ausgeblendet (Hoehe 0) behaelt den Stand', () => {
  assert.equal(measureClamp(null, 0, true), true);
  assert.equal(measureClamp(null, 0, false), false);
});
