// scripts/test-ci.js: gestempelt wird ein stabilisiertes Modul nur nach einem
// Lauf, der auch Unit und Integration gefahren hat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { parseFlags } = createRequire(import.meta.url)('../../scripts/test-ci.js');

test('Stempel nur mit den Gates', () => {
  assert.deepEqual(parseFlags(['--stable']), { playwrightOnly: false, stable: true, stamp: true });
  assert.equal(parseFlags(['--stable', '--playwright-only']).stamp, false);
  assert.equal(parseFlags([]).stamp, false);
});
