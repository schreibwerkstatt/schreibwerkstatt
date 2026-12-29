// Schreibhilfen je Buch (public/js/shared/writing-aids.js): Normalisieren der
// Übersteuerung und Verrechnen mit der globalen Einstellung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWritingAids, hasWritingAids, resolveWritingAids, withRepeatIgnore, patchWritingAids, normalizeRepeatIgnore, repeatIgnoreKeys, REPEAT_IGNORE_MAX,
  normalizeSectionHidden, stylePrefsInSection,
} from '../../public/js/shared/writing-aids.js';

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
    styleMarks: { enabled: true, cats: { filler: true, weak: true, long: true, repeat: false }, sentenceMax: 50, repWindow: 30, skipDialog: false },
  });
});

test('skipDialog: je Buch übersteuerbar', () => {
  const eff = resolveWritingAids(GLOBAL, { styleMarks: { enabled: true, skipDialog: true } });
  assert.equal(eff.styleMarks.skipDialog, true);
  assert.equal(resolveWritingAids(GLOBAL, {}).styleMarks.skipDialog, false);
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

test('repeatIgnore: Schreibweise bleibt, Vergleich ohne Gross/Klein, NFC, ohne Doppelte, neueste zuletzt, gedeckelt', () => {
  const nfd = 'Ka\u0308rtchen';
  assert.deepEqual(normalizeRepeatIgnore(['Kunst', ' kunst ', nfd, '', 7, 'x'.repeat(61), 'Board']), ['kunst', 'Kärtchen', 'Board']);
  assert.deepEqual(normalizeRepeatIgnore(['a', 'b', 'a']), ['b', 'a']);
  const many = Array.from({ length: REPEAT_IGNORE_MAX + 5 }, (_, i) => 'w' + i);
  const n = normalizeRepeatIgnore(many);
  assert.equal(n.length, REPEAT_IGNORE_MAX);
  assert.equal(n.at(-1), 'w' + (REPEAT_IGNORE_MAX + 4));
  assert.deepEqual(normalizeWritingAids({ repeatIgnore: [] }), {});
  assert.deepEqual(normalizeWritingAids({ repeatIgnore: 'kunst' }), {});
});

test('repeatIgnore: hinzufügen/entfernen lässt die übrigen Schlüssel stehen', () => {
  const base = { readability: false, styleMarks: { enabled: true } };
  const a = withRepeatIgnore(base, 'Kunst', true);
  assert.deepEqual(a.repeatIgnore, ['Kunst']);
  assert.deepEqual([...repeatIgnoreKeys(a.repeatIgnore)], ['kunst']);
  // Bestand in Kleinschreibung: erneut ignoriert übernimmt er die Schreibweise.
  assert.deepEqual(withRepeatIgnore({ repeatIgnore: ['kunst'] }, 'Kunst', true).repeatIgnore, ['Kunst']);
  assert.equal(a.readability, false);
  assert.equal(a.styleMarks.enabled, true);
  assert.deepEqual(withRepeatIgnore(a, 'kunst', true).repeatIgnore, ['kunst']);
  const b = withRepeatIgnore(a, 'kunst', false);
  assert.equal('repeatIgnore' in b, false);
  assert.equal(b.readability, false);
});

test('repeatIgnore: zählt nicht als Übersteuerung, kommt aber in die wirksamen Werte', () => {
  assert.equal(hasWritingAids({ repeatIgnore: ['kunst'] }), false);
  assert.equal(hasWritingAids({ repeatIgnore: ['kunst'], readability: true }), true);
  const eff = resolveWritingAids(GLOBAL, { repeatIgnore: ['kunst'] });
  assert.deepEqual(eff.repeatIgnore, ['kunst']);
  assert.equal(eff.styleMarks.repWindow, 50, 'Stilmarkierungen bleiben global');
  assert.deepEqual(resolveWritingAids(GLOBAL, {}).repeatIgnore, []);
});

test('patchWritingAids: ändert nur Genanntes, null entfernt, Rest bleibt', () => {
  const base = { readability: false, styleMarks: { enabled: true, cats: { long: false }, sentenceMax: 22 }, repeatIgnore: ['Kunst'] };
  assert.deepEqual(patchWritingAids(base, { repeatIgnore: { word: 'Board', ignored: true } }).repeatIgnore, ['Kunst', 'Board']);
  const hidden = patchWritingAids(base, { set: { styleMarks: { cats: { weak: false } } } });
  assert.deepEqual([hidden.styleMarks.cats.weak, hidden.styleMarks.cats.long, hidden.styleMarks.sentenceMax, hidden.styleMarks.enabled], [false, false, 22, true]);
  assert.deepEqual(hidden.repeatIgnore, ['Kunst']);
  assert.deepEqual(patchWritingAids(base, { set: { styleMarks: null, readability: null } }), { repeatIgnore: ['Kunst'] });
  // Ausschnitt ohne Bestand legt keine Übersteuerung an (sie wäre «aus»).
  assert.deepEqual(patchWritingAids({ readability: true }, { set: { styleMarks: { cats: { weak: false } } } }), { readability: true });
});

test('repeatIgnoreKeys mit Lexikon: Wortform bringt ihre Grundform mit, ein Nomen nie das gleichlautende Verb', async () => {
  const { readFileSync } = await import('node:fs');
  const { Fsa, makeLookup } = await import('../../public/js/shared/morfologik.js');
  const { createLemmatizer, LEXICON_DICT } = await import('../../public/js/shared/lemma.js');
  const { makeRepetitionKey } = await import('../../public/js/shared/repetition-key.js');
  const buf = readFileSync(new URL('../../public/' + LEXICON_DICT, import.meta.url));
  const repKey = makeRepetitionKey(createLemmatizer(makeLookup(new Fsa(new Uint8Array(buf)))));
  const keys = (list) => [...repeatIgnoreKeys(list, repKey)].sort();
  // Vor dem Laden des Lexikons ignorierte Wortformen.
  assert.deepEqual(keys(['Häusern']), ['haus', 'häusern']);
  assert.deepEqual(keys(['ging']), ['gehen', 'ging']);
  // Klein gespeicherte Nomen: «fallen», «blicken», «machen» bleiben markiert.
  for (const w of ['fall', 'blick', 'macht', 'Fall']) assert.deepEqual(keys([w]), [w.toLowerCase()]);
});

test('stylePrefsInSection: blendet nur aus, schaltet nie ein', () => {
  const prefs = { enabled: true, cats: { filler: true, weak: true, long: false, repeat: true }, sentenceMax: 25, repWindow: 40, readability: true };
  assert.equal(stylePrefsInSection(prefs, undefined), prefs);
  const weak = stylePrefsInSection(prefs, ['weak']);
  assert.deepEqual(weak, { ...prefs, cats: { filler: true, weak: false, long: false, repeat: true } });
  assert.equal(prefs.cats.weak, true, 'Eingabe bleibt unverändert');
  assert.deepEqual([stylePrefsInSection(prefs, ['readability']).readability, stylePrefsInSection(prefs, ['readability']).enabled], [false, true]);
  const all = stylePrefsInSection(prefs, ['all']);
  assert.deepEqual([all.enabled, all.readability], [false, false]);
  assert.equal(stylePrefsInSection({ ...prefs, enabled: false }, ['weak']).enabled, false);
});

test('normalizeSectionHidden: nur bekannte Werte, feste Folge', () => {
  assert.deepEqual(normalizeSectionHidden(['readability', 'x', 'weak', 'weak']), ['weak', 'readability']);
  assert.deepEqual(normalizeSectionHidden(null), []);
});
