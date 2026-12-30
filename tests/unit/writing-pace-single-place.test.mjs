// Schreibtempo + Prognose haben genau einen Rechenkern: public/js/writing-pace.js
// (docs/my-stats.md „Bücher & Ziele / Prognose"). Geprueft wird: kein anderes
// Modul fuehrt eigene Schwellen fuer Spruenge/Prognose-Grenze oder teilt einen
// Restumfang selbst durch ein Tempo — sonst zeigen Uebersicht und „Meine
// Statistik" fuer dasselbe Buch zwei Daten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLIC_DIR, lineOf, rel, walk } from './_helpers/scan.mjs';

const HOME = new Set(['public/js/writing-pace.js']);
const FORBIDDEN = [
  /\b(?:JUMP_CHARS_PER_DAY|FORECAST_MAX_DAYS|MIN_HISTORY_DAYS|PACE_WINDOW_DAYS)\s*=/,
  /\/\s*(?:[\w$]+\.)*(?:pace|recentDailyChars)\b/,
];
// Kommentare zaehlen nicht (Zeilennummern bleiben stehen).
const strip = (s) => s
  .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
  .replace(/^\s*\/\/.*$/gm, '');

test('nur der geteilte Baustein: writing-pace', () => {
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
  assert.deepEqual(hits, [], 'writing-pace.js (writtenPace/forecastFinish) verwenden');
});
