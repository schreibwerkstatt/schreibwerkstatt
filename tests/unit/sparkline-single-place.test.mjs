// Sparkline der Kacheln: Geometrie nur in public/js/cards/sparkline.js, Markup
// nur in partials/tile-sparkline.html (DESIGN.md „Book-Overview-Tiles").
// Geprueft wird: keine zweite Kurve mit eigenen Hover-Spalten, und der viewBox im
// Fragment (Literal, weil ein gebundener nicht wirkt) deckt sich mit SPARK_BOX.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPARK_BOX } from '../../public/js/cards/sparkline.js';
import { PUBLIC_DIR, PARTIALS_DIR, lineOf, rel, walk } from './_helpers/scan.mjs';

const HOME = new Set(['public/partials/tile-sparkline.html', 'public/js/cards/sparkline.js']);
const FORBIDDEN = [
  /class="[^"]*\boverview-sparkline(?:-[\w-]+)?\b/,
  /\bcolLeft\s*[:=]/,
];
// Kommentare zaehlen nicht (Zeilennummern bleiben stehen).
const strip = (s) => s
  .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  .replace(/^\s*\/\/.*$/gm, '');

test('nur der geteilte Baustein: sparkline', () => {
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
  assert.deepEqual(hits, [], '@include tile-sparkline + sparklineGeometry verwenden');
});

test('viewBox im Fragment = SPARK_BOX, Verlauf in einer x-id-Klammer', () => {
  const html = readFileSync(join(PARTIALS_DIR, 'tile-sparkline.html'), 'utf8');
  assert.ok(html.includes(`viewBox="0 0 ${SPARK_BOX.w} ${SPARK_BOX.h}"`));
  assert.match(html, /x-id="\['spark-grad'\]"/);
});
