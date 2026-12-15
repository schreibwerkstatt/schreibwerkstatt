// Gate fuer Chips (DESIGN.md «Chips (.chip, .filter-chip)»): ein gesetzter Wert
// mit Entfernen-Knopf ist `.chip` + `.chip-remove` (Reihe `.chip-row`), ein
// Umschalter in einer Filter-/Kontextreihe ist `.filter-chip`. Optik nur aus
// components/chip.css.
//
// Geprueft wird:
//   1. Die Chip-Klassen haben ausserhalb von chip.css keine eigene Regel. Eine
//      Feature-Klasse darf einen Zustand dazulegen (`.chip.figur-…--ungueltig`),
//      aber nie die Chip-Klasse allein stylen.
//   2. Kein Klon: keine `*-chip-remove`-Klasse und keine `*-chip--active`/
//      `*-chip--on`-Regel in einer Feature-Datei.
//   3. Der Kern der Schlagwort-Eingabe rendert `.chip`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, cssRules as rulesOf, cssSources, splitTop } from './_helpers/scan.mjs';

const HOME = 'public/css/components/chip.css';
const CHIP = new Set(['chip', 'chip-row', 'chip-text', 'chip-remove', 'filter-chip', 'filter-chip--active']);

const cssRules = () => cssSources({ exclude: [HOME, /\/share\/|share\.css/] })
  .flatMap(({ rel: file, text }) => rulesOf(text).map((r) => ({ file, sel: r.selector })));

test('Chip-Klassen nur in chip.css gestylt', () => {
  const bad = [];
  for (const { file, sel } of cssRules()) {
    for (const part of splitTop(sel)) {
      const compound = part.split(/[\s>+~]+/).pop() || '';
      const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      if (classes.length && classes.every((c) => CHIP.has(c))) bad.push(`${file}: ${part.trim()}`);
    }
  }
  assert.deepEqual(bad, [], 'eigene Chip-Optik — gehoert nach components/chip.css (Feature-Klasse nur fuer Zustand/Layout):\n' + bad.join('\n'));
});

test('kein Chip-Klon in Feature-CSS', () => {
  const bad = cssRules()
    .filter(({ sel }) => /\.[\w-]+-chip-remove\b|\.[\w-]+-chip--(?:active|on)\b|\.[\w-]+-pill\.is-active\b/.test(sel))
    .map(({ file, sel }) => `${file}: ${sel.replace(/\s+/g, ' ')}`);
  assert.deepEqual(bad, [], 'nachgebauter Chip — .chip/.chip-remove bzw. .filter-chip verwenden:\n' + bad.join('\n'));
});

test('tagInput rendert .chip', () => {
  const src = readFileSync(join(JS_DIR, 'tag-input.js'), 'utf8');
  assert.match(src, /class=\\?"chip\\?"/);
  assert.match(src, /class=\\?"chip-remove\\?"/);
});
