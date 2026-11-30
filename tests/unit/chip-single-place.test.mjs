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
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const rel = (f) => relative(ROOT, f);
const HOME = 'public/css/components/chip.css';
const CHIP = new Set(['chip', 'chip-row', 'chip-text', 'chip-remove', 'filter-chip', 'filter-chip--active']);

function walk(dir, ext, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) { if (entry !== 'vendor') walk(full, ext, out); }
    else if (entry.endsWith(ext)) out.push(full);
  }
  return out;
}

const cssRules = () => walk(join(ROOT, 'public/css'), '.css')
  .filter((f) => rel(f) !== HOME && !/\/share\/|share\.css/.test(rel(f)))
  .flatMap((f) => {
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...src.matchAll(/([^{}@]+)\{[^{}]*\}/g)].map((m) => ({ file: rel(f), sel: m[1].trim() }));
  });

test('Chip-Klassen nur in chip.css gestylt', () => {
  const bad = [];
  for (const { file, sel } of cssRules()) {
    for (const part of sel.split(',')) {
      const compound = part.trim().split(/[\s>+~]+/).pop() || '';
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
  const src = readFileSync(join(ROOT, 'public/js/tag-input.js'), 'utf8');
  assert.match(src, /class=\\?"chip\\?"/);
  assert.match(src, /class=\\?"chip-remove\\?"/);
});
