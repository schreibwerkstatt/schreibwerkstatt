// Sanfter Eintritt an einem Ort (components/enter-fade.css, DESIGN.md «Motion-Patterns»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules, cssSources } from './_helpers/scan.mjs';

const css = readFileSync(new URL('../../public/css/components/enter-fade.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const split = (sel) => sel.split(/,(?![^(]*\))/).map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean).sort();
const [blend, start] = css.split('@starting-style');
const lists = (part) => [...part.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(m => split(m[1]));

test('beide Listen nennen dieselben Flächen', () => {
  assert.ok(lists(start).length > 10);
  assert.deepEqual(lists(blend.replace('@layer components {', '')).sort(), lists(start).sort());
});

test('eine schwebende Fläche der Popover-Ebene hat einen Eintritt', () => {
  const entering = cssSources().map(s => s.text.split('@starting-style').slice(1).map(t => t.slice(0, 1500)).join('\n')).join('\n');
  // Kein Eintritt: Text am Caret, Ziehgriffe und Hüllen ohne eigene Fläche; der Lektorat-Tipp
  // (stabilisiertes Modul) und das Wort-Popover (Bundle der nativen Clients); Tagesziel, Sprint und Info-Blase blenden über x-transition.
  const NONE = new Set(['name-complete-ghost', 'name-complete-chip', 'synonym-menu', 'lektorat-tip', 'word-popover', 'ablage-hang',
    'plot-swim-lane', 'today-ring-popover', 'header-sprint-popover', 'tok-tooltip']);
  const missing = [];
  for (const { rel, text } of cssSources({ exclude: ['public/css/share/'] })) {
    for (const { selector, body } of cssRules(text)) {
      if (!/z-index:\s*var\(--z-popover(-top)?\)/.test(body)) continue;
      for (const sel of split(selector)) {
        const cls = sel.match(/\.([\w-]+)/)?.[1];
        if (cls && !NONE.has(cls) && !new RegExp(`\\.${cls}(?![\\w-])`).test(entering)) missing.push(`${rel}: .${cls}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'In components/enter-fade.css eintragen (beide Listen)');
});
