// Nebeneinander stehende Controls tragen dieselbe Randstufe.
//
// `--border-thin` (0.5px) zeichnet nur WebKit auf HiDPI (Safari, macOS-Client)
// als Haarlinie — auch im Layout. Chromium und Firefox runden auf 1px. Steht ein
// Knopf mit 0.5px neben einem Feld mit 1px, ist er darum nur in Safari 1px
// niedriger, und kein Chromium-E2E sieht es. Deshalb hier die Regel selbst:
//   Default-Groesse:  button  == input/select/.combobox-trigger  (1px)
//   Compact-Groesse:  .btn-compact == .combobox-wrap--compact .combobox-trigger
//                     == .filter-bar .filter-search-input        (--border-thin)
// DESIGN.md "Border-Width", tokens/spacing.css.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CSS = new URL('../../public/css/', import.meta.url).pathname;
const read = (f) => readFileSync(join(CSS, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// Randbreite einer Regel: aus `border-width:` oder dem ersten Glied von `border:`.
function borderWidth(file, selector) {
  const src = read(file);
  // Erste Regel, deren Selektorliste den Selektor als eigenes Glied enthaelt.
  const m = [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((r) => [null, r[2], r[1].split(',').map((x) => x.trim().replace(/\s+/g, ' '))])
    .find((r) => r[2].includes(selector));
  assert.ok(m, `${file}: Regel ${selector} nicht gefunden`);
  const bw = m[1].match(/border-width\s*:\s*([^;]+);/);
  if (bw) return bw[1].trim();
  const b = m[1].match(/(?<![\w-])border\s*:\s*(\S+)/);
  assert.ok(b, `${file}: ${selector} setzt keinen Rand`);
  return b[1].trim();
}

test('Default-Controls: Knopf mit demselben Rand wie Feld und Combobox', () => {
  const field = borderWidth('components/card-form/form-elements.css', '.card-form-input');
  assert.equal(borderWidth('components/combobox.css', '.combobox-trigger'), field);
  assert.equal(borderWidth('components/buttons-badges.css', 'button'), field,
    'button traegt einen anderen Rand als die Felder daneben — in Safari/macOS-Client 1px niedriger');
});

test('Compact-Controls: Knopf, Combobox und Suchfeld mit derselben Randstufe', () => {
  const combo = borderWidth('components/combobox.css', '.combobox-wrap--compact .combobox-trigger');
  assert.equal(borderWidth('components/card-form/card-blocks.css', '.filter-bar .filter-search-input'), combo);
  assert.equal(borderWidth('components/buttons-badges.css', '.btn-compact'), combo,
    '.btn-compact muss die Randstufe der Compact-Combobox ausdruecklich tragen (button hat 1px)');
});
