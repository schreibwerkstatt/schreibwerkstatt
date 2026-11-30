// Gate fuer Farbpunkte (DESIGN.md «Farbpunkt (.dot)»): jede Farb-Markierung
// neben einem Text ist `.dot` (eckig, 8/6/10 px, Kontur- und Leer-Variante) aus
// components/dot.css. Die Karte liefert nur die Farbe als `--dot-color`.
//
// Geprueft wird: eine `*-dot`-Klasse in Feature-CSS setzt weder Groesse noch
// Rundung noch Flaeche (width/height/border-radius/background) — sie traegt
// nur `--dot-color`, Abstand, Ausrichtung, Animation.
// Ausnahme: Punkte IN einem Diagramm (Liste ALLOW), die als Datenmarke auf
// einer Achse sitzen und rund sein duerfen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const rel = (f) => relative(ROOT, f);

const ALLOW = {
  'plot-tension-dot': 'Datenpunkt auf der Spannungskurve der Plot-Werkstatt (Diagramm, Hit-Fläche via ::before)',
};

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

test('Farbpunkte nur aus dot.css geformt', () => {
  const bad = [];
  for (const f of walk(join(ROOT, 'public/css'))) {
    const r = rel(f);
    if (r === 'public/css/components/dot.css' || /\/share\/|share\.css|tokens/.test(r)) continue;
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim();
      const dots = [...sel.matchAll(/\.([\w-]+-dot)(?![\w-]*[a-z]-)\b/g)].map((x) => x[1]).filter((c) => !ALLOW[c]);
      if (!dots.length) continue;
      if (/(?:^|;|\s)(?:width|height|border-radius|background)\s*:/.test(m[2])) bad.push(`${r}: ${sel.replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(bad, [],
    'eigener Farbpunkt — `.dot` (+ --sm/--lg/--outline/--empty) setzen, die Feature-Klasse traegt nur --dot-color:\n' + bad.join('\n'));
});

test('Allowlist ist nicht verwaist', () => {
  const css = walk(join(ROOT, 'public/css')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const stale = Object.keys(ALLOW).filter((c) => !css.includes(`.${c}`));
  assert.deepEqual(stale, []);
});
