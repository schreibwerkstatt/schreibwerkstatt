// Gate gegen Ruckeln in horizontal scrollenden Boards (public/css/CLAUDE.md
// „Horizontal scrollende Boards ruckelfrei").
//
// Geprueft wird:
//   1. Kein `scroll-snap-type` in public/css. Der Snap korrigiert die Position
//      nach dem Trackpad-Scroll sichtbar nach (Sprung auf den Spaltenanfang) —
//      das liest sich als Ruckeln.
//   2. Keine Hover-Regel mit Lift (`transform: translateY(-…)`) — eine Karte
//      zeigt Hover per Schatten, nicht per Bewegung (beim Scrollen hebt und
//      senkt sich sonst jede Karte, die unter dem Cursor durchgleitet).
//   3. Jeder Container einer Gegenregel `.<container>.is-scrolling .<karte>:hover`
//      (Hover-Schatten beim Scrollen aus) bindet im Markup den Scroll-Zustand
//      (`_bindScrollFade($el…)`, public/js/scroll-fade.js) — ohne ihn wird
//      `.is-scrolling` nie gesetzt und die Gegenregel ist tot.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const CSS_DIR = join(REPO_ROOT, 'public', 'css');
const PARTIALS_DIR = join(REPO_ROOT, 'public', 'partials');
const INDEX_HTML = join(REPO_ROOT, 'public', 'index.html');

function walk(dir, ext, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, ext, out);
    else if (entry.endsWith(ext)) out.push(full);
  }
  return out;
}
const rel = (p) => relative(REPO_ROOT, p);
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');

// Innerste Regeln (Selektor + Block ohne verschachtelte Klammern) — @layer/@media
// fallen als Wrapper weg, ihre Kinder werden einzeln gefunden.
function rules(src) {
  const out = [];
  for (const m of stripComments(src).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selectors: m[1].split(',').map(s => s.trim().replace(/\s+/g, ' ')), body: m[2] });
  }
  return out;
}

const cssFiles = walk(CSS_DIR, '.css');

test('kein scroll-snap-type in public/css', () => {
  const hits = [];
  for (const file of cssFiles) {
    const src = stripComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/scroll-snap-type\s*:\s*([^;}]+)/g)) {
      if (m[1].trim() !== 'none') hits.push(`${rel(file)}: scroll-snap-type: ${m[1].trim()}`);
    }
  }
  assert.deepEqual(hits, [], `scroll-snap laesst H-Scroll nachspringen:\n  ${hits.join('\n  ')}`);
});

// Hover-Regeln mit Lift: `.<karte>:hover { transform: translateY(-…) }`.
function liftRules() {
  const hits = [];
  for (const file of cssFiles) {
    for (const r of rules(readFileSync(file, 'utf8'))) {
      if (!/transform\s*:\s*[^;]*translateY\(\s*-/.test(r.body)) continue;
      for (const sel of r.selectors) {
        if (/:hover\b/.test(sel)) hits.push(`${rel(file)}: ${sel}`);
      }
    }
  }
  return hits;
}

test('Karten heben sich beim Hover nicht (kein translateY-Lift)', () => {
  assert.deepEqual(liftRules(), [],
    `Hover-Rueckmeldung einer Karte ist der Schatten, keine Bewegung:\n  ${liftRules().join('\n  ')}`);
});

// Gegenregeln `.<container>.is-scrolling .<karte>:hover` (Hover-Zustand beim
// H-Scroll unterdruecken) → Container-Klassen.
function scrollingContainers() {
  const out = [];
  for (const file of cssFiles) {
    for (const r of rules(readFileSync(file, 'utf8'))) {
      for (const sel of r.selectors) {
        const m = sel.match(/^\.([\w-]+)\.is-scrolling \.[\w-]+:hover$/);
        if (m) out.push({ file: rel(file), container: m[1] });
      }
    }
  }
  return out;
}

test('Container der Gegenregel bindet den Scroll-Zustand im Markup', () => {
  const found = scrollingContainers();
  assert.ok(found.length > 0, 'Selbsttest: keine .is-scrolling-Gegenregel gefunden — Regex veraltet?');
  const markup = [...walk(PARTIALS_DIR, '.html'), INDEX_HTML].map(f => readFileSync(f, 'utf8')).join('\n');
  const tags = [...markup.matchAll(/<\w+\b[^>]*>/g)].map(m => m[0]);
  const missing = [];
  for (const { file, container: c } of found) {
    const bound = tags.some(t => new RegExp(`class="[^"]*\\b${c}\\b[^"]*"`).test(t) && /_bindScrollFade\(\$el/.test(t));
    if (!bound) missing.push(`${file}: .${c} ohne x-init="$app._bindScrollFade($el, { idleMs: 200 })"`);
  }
  assert.deepEqual(missing, [], `.is-scrolling wird nie gesetzt:\n  ${missing.join('\n  ')}`);
});
