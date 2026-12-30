// Balken um den Median: Median, Ausschlag und Extrem-Marker nur aus
// divergingRows (public/js/cards/diverging.js, DESIGN.md „Book-Overview-Tiles").
// Geprueft wird: kein anderes Modul rechnet Lage oder Breite des Balkens selbst.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLIC_DIR, lineOf, rel, walk } from './_helpers/scan.mjs';

const HOME = new Set(['public/js/cards/diverging.js']);
const FORBIDDEN = [
  /\bbarLeftPct\s*[:=](?!=)/,
  /\bbarWidthPct\s*[:=](?!=)/,
];
// Kommentare zaehlen nicht (Zeilennummern bleiben stehen).
const strip = (s) => s
  .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  .replace(/^\s*\/\/.*$/gm, '');

test('nur der geteilte Baustein: diverging', () => {
  const hits = [];
  let home = 0;
  for (const file of walk(PUBLIC_DIR, { ext: ['.js'], skipDirs: ['vendor', 'i18n'] })) {
    const src = strip(readFileSync(file, 'utf8'));
    for (const re of FORBIDDEN) {
      const m = re.exec(src);
      if (!m) continue;
      if (HOME.has(rel(file))) home++;
      else hits.push(`${rel(file)}:${lineOf(src, m.index)}`);
    }
  }
  assert.ok(home > 0, 'Muster trifft nicht einmal den Baustein selbst — Gate ist blind');
  assert.deepEqual(hits, [], 'divergingRows verwenden');
});
