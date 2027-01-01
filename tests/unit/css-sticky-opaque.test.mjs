// Was beim Scrollen stehen bleibt, deckt den Inhalt darunter: jede Regel mit
// `position: sticky` trägt eine deckende Fläche, ebenso die Zustände der
// schwebenden Docks. Die Tönungs-Token (--color-hover, --color-accent-soft …)
// sind durchscheinend und brauchen --color-surface/--color-bg als Grund.
// Randgeometrie (Streifen neben der Fläche): tests/e2e-app/history-row-a11y.spec.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../public/css/', import.meta.url).pathname;
const OPAQUE = /var\(--(?:[\w-]*surface|color-bg|color-book-editor-bg|share-bg)\b/;

// Ohne eigene Fläche zulässig: unter diesen Elementen läuft kein Inhalt durch.
const NO_BACKGROUND_NEEDED = new Map([
  ['.layout-sidebar', 'eigene Spalte'],
  ['.layout-sidebar > .sidebar-resize-handle::before', 'eigene Spalte (Griff)'],
  ['.sidebar-edge-track > .icon', 'Symbol im leeren Seitenrand, nichts läuft darunter durch'],
  ['.aside-split--on .aside-split-aside', 'eigene Spalte'],
  ['.aside-split--on > .aside-split-stack', 'eigene Spalte'],
  ['.aside-split--on > .aside-split-handle::before', 'eigene Spalte (Griff)'],
  ['.aside-split--solo .aside-split-aside', 'eigene Spalte'],
  ['.aside-split--solo > .aside-split-handle::before', 'eigene Spalte (Griff)'],
  ['.share-layout--has-toc .share-toc', 'eigene Spalte'],
  ['.public-legal-toc', 'eigene Spalte'],
  ['.book-editor-outline', 'eigene Spalte'],
  ['.tabs-rail-layout > .tabs.tabs--rail', 'eigene Spalte'],
  ['.stt-dock', 'nur Anker, Tasten decken selbst'],
  ['.tts-dock', 'nur Anker, Tasten decken selbst'],
  ['.ablage-hang', 'Anker ohne Höhe'],
  ['.has-top-edge #editor-card:not(.focus-host, .editor-card--fullscreen)::before', 'nur Kantenlinie'],
  ['.figur-alter-detail', 'volle Zeilenbreite, nichts daneben'],
  ['.plot-links-act-name', 'allein in der Kopfzelle'],
  ['.ap-group-label', 'allein in der Zeile'],
  ['.board-col-head--sticky', 'Fläche kommt von .board-col-head'],
  ['.overview-streak-corner, .overview-streak-day', 'Fläche kommt von .overview-streak-corner'],
]);

function rules() {
  const out = [];
  for (const f of readdirSync(ROOT, { recursive: true }).filter(n => n.endsWith('.css'))) {
    const css = readFileSync(join(ROOT, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
      const background = /(?:^|;)\s*background(?:-color)?:\s*([^;]+)/.exec(m[2])?.[1];
      out.push({ file: f, selector: m[1].trim().replace(/\s+/g, ' '), body: m[2], background });
    }
  }
  return out;
}

const isOpaque = (bg) => !!bg && OPAQUE.test(bg) && !/surface\)\s*\d+%,\s*transparent\)(?!.*surface)/.test(bg);

test('sticky-Elemente decken den durchscrollenden Inhalt', () => {
  const sticky = rules().filter(r => /position:\s*sticky/.test(r.body));
  assert.ok(sticky.length > 30, 'Scan findet die sticky-Regeln');
  const bad = sticky
    // Milchglas: 95 % Fläche plus Weichzeichner, Text darunter ist nicht lesbar.
    .filter(r => !isOpaque(r.background) && !/backdrop-filter:[^;]*blur/.test(r.body))
    .filter(r => r.background || !NO_BACKGROUND_NEEDED.has(r.selector))
    .map(r => `${r.file}: ${r.selector} → ${r.background ?? 'keine Fläche'}`);
  assert.deepEqual(bad, []);
  const known = new Set(sticky.map(r => r.selector));
  assert.deepEqual([...NO_BACKGROUND_NEEDED.keys()].filter(s => !known.has(s)), [], 'veraltete Ausnahmen');
});

test('Dock-Tasten bleiben auch im aktiven Zustand deckend', () => {
  const docks = rules().filter(r => r.background && /(?:stt|tts)-(?:dock-)?btn[^\s:]*(?:\.is-|\[)/.test(r.selector));
  assert.ok(docks.length >= 3, 'Notebook-Vorlesen, Diktat, Share-Reader');
  assert.deepEqual(docks.filter(r => !isOpaque(r.background)).map(r => `${r.file}: ${r.selector}`), []);
});
