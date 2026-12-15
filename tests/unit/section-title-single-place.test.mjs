// Gate fuer den Abschnitts-Titel (DESIGN.md „Karten-Innenraum", public/css/CLAUDE.md):
// die gesperrte Caps-Zeile ueber einem Abschnitt heisst ausschliesslich
// `.card-section-title` — in Karten wie in Leseansichten (Review, Lektorat,
// Figuren-Detail). Labels im Fliesstext tragen zusaetzlich `--inline`.
//
// Geprueft wird:
//   1. Ausserhalb von card-blocks.css setzt kein CSS Schrift-/Farb-Optik auf
//      den Titel — Abweichungen tragen nur Abstand/Layout/Deko.
//   2. Keine zweite Klasse `…-section-title` fuer dieselbe Rolle (HTML, JS, CSS).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLIC_DIR, assertLookOnlyIn, lineOf, rel, walk } from './_helpers/scan.mjs';

const OWNER_CSS = 'public/css/components/card-form/card-blocks.css';

const BASE = 'card-section-title';
const ALLOWED = new Set([BASE, `${BASE}--inline`]);
const LOOK_PROPS = /^(color|font-size|font-style|font-weight|font-family|text-transform|letter-spacing)$/;

test('Optik des Abschnitts-Titels nur in card-blocks.css', () => {
  assertLookOnlyIn({
    target: BASE, props: LOOK_PROPS, owners: [OWNER_CSS],
    // Pseudo-Elemente (::before-Tick) sind Deko, nicht die Titelschrift.
    skipPseudo: true,
    message: `Die Schrift des Abschnitts-Titels kommt aus ${OWNER_CSS} — Feature-CSS traegt nur Abstand/Layout:`,
  });
});

test('Kein zweiter Abschnitts-Titel neben card-section-title', () => {
  const bad = [];
  for (const file of walk(PUBLIC_DIR, { exts: ['.html', '.js', '.css'], skipDirs: ['vendor', 'fonts'] })) {
    if (rel(file) === 'public/sw-manifest.js') continue;
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?<![\w-])\.?([a-z][\w-]*-section-title[\w-]*)/g)) {
      if (!ALLOWED.has(m[1])) bad.push(`${rel(file)}:${lineOf(src, m.index)}  ${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], `Abschnitts-Titel nur als \`${BASE}\` (+ \`--inline\`):\n` + bad.join('\n'));
});
