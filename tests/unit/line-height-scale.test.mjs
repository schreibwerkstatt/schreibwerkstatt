// Ratsche fuer die Zeilenhoehen-Skala (tokens/typography.css): `line-height`
// kommt aus `--lh-tight|base|relaxed`; 0 und 1 (Icon-/Zeilen-Geometrie) und
// px-Werte (feste Control-Hoehe) stehen literal.
//
// WARUM: neben den drei Stufen standen acht weitere Rohwerte. Gezaehlt wird je
// Wert statt je Datei — der Bestand verteilt sich auf rund 50 Dateien mit je ein,
// zwei Treffern. Ein neuer Wert oder ein weiterer Treffer macht CI rot; wer
// einen Rohwert ersetzt, zieht die Zahl nach unten.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cssSources, lineOf } from './_helpers/scan.mjs';

// share/ und landing* haben eine eigene Typografie (wie in font-size-scale.test.mjs).
const EXCLUDED = ['public/css/tokens/', 'public/css/share/', 'public/css/share.css', 'public/css/landing'];
const CEILING = { 1.18: 3, 1.25: 1, 1.3: 8, 1.35: 3, 1.4: 30, 1.5: 31, 1.55: 7, 1.7: 3, 1.85: 1 };

test('line-height kommt aus --lh-* (Ratsche fuer Rohwerte)', () => {
  const found = {};
  for (const { rel, text } of cssSources({ exclude: EXCLUDED })) {
    for (const m of text.matchAll(/(?<![\w-])line-height\s*:\s*(\d*\.?\d+)(?![\w.])/g)) {
      const v = parseFloat(m[1]);
      if (v === 0 || v === 1) continue;
      (found[v] ??= []).push(`${rel}:${lineOf(text, m.index)}`);
    }
  }
  const fails = [];
  for (const v of new Set([...Object.keys(CEILING), ...Object.keys(found)])) {
    const n = found[v]?.length || 0, max = CEILING[v] || 0;
    if (n > max) fails.push(`line-height ${v}: ${n} > ${max} — --lh-* nehmen\n      ${found[v].join('\n      ')}`);
    else if (n < max) fails.push(`line-height ${v}: nur noch ${n} statt ${max} — CEILING nachziehen`);
  }
  assert.deepEqual(fails, [], fails.join('\n  '));
});
