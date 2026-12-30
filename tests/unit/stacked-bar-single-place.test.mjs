// Gestapelter Balken mit Legende: Segmente nur aus public/js/cards/stacked-bar.js,
// Markup nur in partials/tile-stacked-bar.html (DESIGN.md „Book-Overview-Tiles").
// Geprueft wird: die Klassen `.overview-stacked-*` tauchen sonst nirgends auf.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLIC_DIR, lineOf, rel, walk } from './_helpers/scan.mjs';

const HOME = new Set(['public/partials/tile-stacked-bar.html', 'public/js/cards/stacked-bar.js']);
const FORBIDDEN = [
  /\boverview-stacked-(?:bar|seg|legend|key)\b/,
];
// Kommentare zaehlen nicht (Zeilennummern bleiben stehen).
const strip = (s) => s
  .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  .replace(/^\s*\/\/.*$/gm, '');

test('nur der geteilte Baustein: stacked-bar', () => {
  const hits = [];
  let home = 0;
  for (const file of walk(PUBLIC_DIR, { ext: ['.js', '.html'], skipDirs: ['vendor', 'i18n'] })) {
    const src = strip(readFileSync(file, 'utf8'));
    for (const re of FORBIDDEN) {
      const m = re.exec(src);
      if (!m) continue;
      if (HOME.has(rel(file))) home++;
      else hits.push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  assert.ok(home > 0, 'Muster trifft nicht einmal den Baustein selbst — Gate ist blind');
  assert.deepEqual(hits, [], '@include tile-stacked-bar + stacked-bar.js verwenden');
});
