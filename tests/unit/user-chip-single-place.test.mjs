// Gate fuer den Personen-Chip (DESIGN.md „Personen-Chip", public/js/user-chip.js):
// Avatar + Name einer Person entstehen ausschliesslich in der Direktive
// `x-user-chip`, die Optik steht ausschliesslich in components/user-chip.css.
//
// Geprueft wird:
//   1. Kein Markup (Partials, index.html, Browser-JS ausser user-chip.js) baut
//      `user-chip`, `user-chip__avatar` oder `user-chip__name` von Hand.
//   2. Jedes `x-user-chip`-Element ist leer — den Inhalt schreibt die Direktive.
//   3. Ausserhalb von user-chip.css stylt keine Regel die Innenteile
//      (`.user-chip__…`) oder `--self`; Layout-Regeln am Chip selbst (Flex in
//      der Wirtszeile) bleiben erlaubt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, assertStyledOnlyIn, htmlFiles, lineOf, rel, walk } from './_helpers/scan.mjs';

const CHIP_JS = 'public/js/user-chip.js';
const CHIP_CSS = 'public/css/components/user-chip.css';

const markupFiles = [...htmlFiles(), ...walk(JS_DIR, '.js')].filter(f => rel(f) !== CHIP_JS);

test('Personen-Chip nur ueber x-user-chip, kein handgebautes Markup', () => {
  const bad = [];
  for (const f of markupFiles) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/class(?:Name)?\s*=\s*["'`][^"'`]*\buser-chip(?:__avatar|__name)?\b(?!-)/g)) {
      bad.push(`${rel(f)}:${lineOf(src, m.index)}`);
    }
  }
  assert.deepEqual(bad, [], `user-chip von Hand gebaut — <span x-user-chip="email"></span> verwenden:\n  ${bad.join('\n  ')}`);
});

test('x-user-chip-Elemente sind leer', () => {
  const bad = [];
  for (const f of markupFiles.filter(p => p.endsWith('.html'))) {
    const src = readFileSync(f, 'utf8');
    // Attributwerte quote-bewusst überspringen: ein Alpine-`=>` trägt ein `>`.
    const attrs = `(?:[^>"']|"[^"]*"|'[^']*')*`;
    const re = new RegExp(`<(\\w+)\\b${attrs}\\bx-user-chip=${attrs}>([\\s\\S]*?)<\\/\\1>`, 'g');
    for (const m of src.matchAll(re)) {
      if (m[2].trim()) bad.push(`${rel(f)}:${lineOf(src, m.index)}`);
    }
  }
  assert.deepEqual(bad, [], `x-user-chip mit Inhalt — Element leer lassen:\n  ${bad.join('\n  ')}`);
});

test('Chip-Optik nur in user-chip.css', () => {
  assertStyledOnlyIn({
    pattern: /\.user-chip(?:__[\w-]+|--self)\b/, owners: [CHIP_CSS],
    message: `Chip-Innenteile ausserhalb von ${CHIP_CSS} gestylt`,
  });
});

test('Personen-Chip nur in geteilten Büchern (bookSharedFlags am Chip oder am Elternelement)', () => {
  const attrs = `(?:[^>"']|"[^"]*"|'[^']*')*`;
  // Optional das direkt umschliessende öffnende Tag, dann der Chip selbst.
  const re = new RegExp(`(?:<\\w+\\b${attrs}>\\s*)?<\\w+\\b${attrs}\\bx-user-chip=${attrs}>`, 'g');
  const bad = [];
  let seen = 0;
  for (const f of markupFiles.filter(p => p.endsWith('.html'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(re)) {
      seen++;
      if (!/x-show="[^"]*\bbookSharedFlags\b/.test(m[0])) bad.push(`${rel(f)}:${lineOf(src, m.index)}`);
    }
  }
  assert.ok(seen > 0, 'kein x-user-chip gefunden — Muster prüfen');
  assert.deepEqual(bad, [], `Name auch ohne Mitautoren sichtbar — x-show mit $app.bookSharedFlags ergänzen:\n  ${bad.join('\n  ')}`);
});
