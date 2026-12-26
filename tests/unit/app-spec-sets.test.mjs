// Aufteilung der App-Specs in Bündel- und Einzeldatei-Satz (scripts/app-spec-sets.js):
// keine Spec darf aus beiden Saetzen fallen, sonst laeuft sie in CI still nie.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { appSpecSets, testMatchFor } = require('../../scripts/app-spec-sets.js');
const { makeTmpDir } = require('./_helpers/tmp-dir.js');

test('jede App-Spec läuft in mindestens einem Satz, nur der Smoke in beiden', () => {
  const { all, einzel, buendel } = appSpecSets();
  assert.ok(einzel.length > 0 && buendel.length > 0);
  assert.deepEqual([...new Set([...einzel, ...buendel])].sort(), all);
  assert.deepEqual(einzel.filter((f) => buendel.includes(f)), ['smoke.spec.js']);
  assert.ok(buendel.includes('bundle.spec.js'), 'bundle.spec.js überspringt sich ohne Bündel');
});

test('Modul-Import und Marker führen in den Einzeldatei-Satz, ein Helfer-Import nicht', () => {
  const dir = makeTmpDir('app-spec-sets-');
  const write = (name, src) => fs.writeFileSync(path.join(dir, name), src);
  write('modul.spec.js', "await import('/js/event-stream.js');");
  write('marker.spec.js', '// @einzeldateien: prüft <link>-Tags');
  write('normal.spec.js', "const h = require('./_helpers/notebook.js');");
  const { einzel, buendel } = appSpecSets(dir);
  assert.deepEqual(einzel, ['marker.spec.js', 'modul.spec.js']);
  assert.deepEqual(buendel, ['normal.spec.js']);
});

test('ohne Satz läuft die ganze Suite, ein unbekannter Satz wirft', () => {
  assert.equal(testMatchFor(undefined), '**/*.spec.js');
  assert.throws(() => testMatchFor('bundle'), /unbekannter Satz/);
});
