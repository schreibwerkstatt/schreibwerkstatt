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
import { assertLookOnlyIn, assertNoStale, cssSources } from './_helpers/scan.mjs';

const OWNER_CSS = 'public/css/components/dot.css';
// Share-Reader (eigene Tokenwelt) und die Token-Definitionen.
const EXCLUDE = [/\/share\/|share\.css|tokens/];

const ALLOW = {
  'plot-tension-dot': 'Datenpunkt auf der Spannungskurve der Plot-Werkstatt (Diagramm, Hit-Fläche via ::before)',
};

const dotClasses = (sel) => [...sel.matchAll(/\.([\w-]+-dot)(?![\w-]*[a-z]-)\b/g)].map((x) => x[1]);

test('Farbpunkte nur aus dot.css geformt', () => {
  assertLookOnlyIn({
    target: (sel) => dotClasses(sel).some((c) => !ALLOW[c]),
    props: /^(width|height|border-radius|background)$/,
    scope: 'any', owners: [OWNER_CSS], exclude: EXCLUDE,
    message: 'eigener Farbpunkt — `.dot` (+ --sm/--lg/--outline/--empty) setzen, die Feature-Klasse traegt nur --dot-color:',
  });
});

test('Allowlist ist nicht verwaist', () => {
  const css = cssSources().map((s) => s.raw).join('\n');
  assertNoStale(ALLOW, (c) => css.includes(`.${c}`));
});
