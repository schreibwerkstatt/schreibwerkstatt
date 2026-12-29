// Zoom/Einpassen an vis-network-Graphen ist ein gemeinsames UI-Muster: ein
// Fragment, eine Optik, ein Zoom-Schritt (DESIGN.md «Graph-Steuerung»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertStyledOnlyIn, walk, JS_DIR, PARTIALS_DIR, rel } from './_helpers/scan.mjs';

const partial = (name) => readFileSync(join(PARTIALS_DIR, `${name}.html`), 'utf8');

test('Graph-Steuerung: jeder Graph bettet das Fragment ein, neben der Zeichenfläche', () => {
  for (const [name, canvas] of [['figuren', 'id="figuren-graph"'], ['motiv', 'id="motiv-graph"']]) {
    const html = partial(name);
    const block = html.slice(html.indexOf(canvas));
    assert.match(block, /class="graph-controls" role="group"[^>]*>\s*<!-- @include graph-controls -->/,
      `${name}.html: .graph-controls mit Fragment nach der Zeichenfläche fehlt`);
    assert.doesNotMatch(html, /graph\.zoom(In|Out)/, `${name}.html: eigene Zoom-Knöpfe`);
  }
});

test('Graph-Steuerung: Zoom-Schritt nur im Kit', () => {
  const eigene = walk(JS_DIR, '.js')
    .filter(f => !rel(f).endsWith('graph-kit/viewport.js') && !rel(f).includes('/vendor/'))
    .filter(f => /moveTo\(\{[^}]*getScale\(\)/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(eigene, []);
});

test('Graph-Steuerung: Optik liegt nur im Komponenten-CSS', () => {
  assertStyledOnlyIn({
    pattern: /\.graph-controls(?![\w-])/, owners: ['public/css/components/graph-controls.css'],
    message: 'eigene Optik der Graph-Steuerung — gehört nach components/graph-controls.css',
  });
});
