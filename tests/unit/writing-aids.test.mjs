// Schreibhilfen je Buch (public/js/shared/writing-aids.js): Normalisieren der
// Übersteuerung und Verrechnen mit der globalen Einstellung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWritingAids, hasWritingAids, resolveWritingAids } from '../../public/js/shared/writing-aids.js';

const GLOBAL = {
  nameAutocomplete: true,
  styleMarks: { enabled: true, cats: { filler: true, weak: true, long: true, repeat: true }, sentenceMax: 30, repWindow: 50, readability: true },
};

test('normalizeWritingAids: nur gültige, gesetzte Schlüssel bleiben', () => {
  assert.deepEqual(normalizeWritingAids(null), {});
  assert.deepEqual(normalizeWritingAids([]), {});
  assert.deepEqual(normalizeWritingAids({ nameAutocomplete: 'ja', readability: 1, foo: true }), {});
  assert.deepEqual(normalizeWritingAids({ nameAutocomplete: false, readability: true }), { nameAutocomplete: false, readability: true });
});

test('normalizeWritingAids: styleMarks wird ganz normalisiert, ohne readability und fremde Schlüssel', () => {
  const n = normalizeWritingAids({ styleMarks: { enabled: true, sentenceMax: 999, readability: true, x: 1, cats: { repeat: false } } });
  assert.deepEqual(n, {
    styleMarks: { enabled: true, cats: { filler: true, weak: true, long: true, repeat: false }, sentenceMax: 50, repWindow: 50 },
  });
});

test('hasWritingAids', () => {
  assert.equal(hasWritingAids({}), false);
  assert.equal(hasWritingAids({ nope: 1 }), false);
  assert.equal(hasWritingAids({ readability: false }), true);
});

test('resolveWritingAids: ohne Übersteuerung gilt global', () => {
  const eff = resolveWritingAids(GLOBAL, {});
  assert.equal(eff.nameAutocomplete, true);
  assert.equal(eff.styleMarks.enabled, true);
  assert.equal(eff.styleMarks.readability, true);
  assert.equal(eff.styleMarks.sentenceMax, 30);
});

test('resolveWritingAids: Tagebuch – alles aus', () => {
  const eff = resolveWritingAids(GLOBAL, {
    nameAutocomplete: false, readability: false,
    styleMarks: { enabled: false, cats: {}, sentenceMax: 30, repWindow: 50 },
  });
  assert.equal(eff.nameAutocomplete, false);
  assert.equal(eff.styleMarks.enabled, false);
  assert.equal(eff.styleMarks.readability, false);
});

test('resolveWritingAids: Teile unabhängig – eigene Schwellen, Lesbarkeit wie global', () => {
  const eff = resolveWritingAids(GLOBAL, { styleMarks: { enabled: true, sentenceMax: 20, cats: { weak: false } } });
  assert.equal(eff.nameAutocomplete, true);
  assert.equal(eff.styleMarks.sentenceMax, 20);
  assert.equal(eff.styleMarks.cats.weak, false);
  assert.equal(eff.styleMarks.readability, true, 'Lesbarkeit bleibt global');
});

test('resolveWritingAids: Buch schaltet an, was global aus ist', () => {
  const eff = resolveWritingAids({ nameAutocomplete: false, styleMarks: null }, { nameAutocomplete: true, readability: true });
  assert.equal(eff.nameAutocomplete, true);
  assert.equal(eff.styleMarks.readability, true);
  assert.equal(eff.styleMarks.enabled, false);
});
