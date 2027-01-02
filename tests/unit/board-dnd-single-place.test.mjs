// Gate fuer das Ziehen von Karten zwischen Board-Zellen (DESIGN.md „Board-Drag",
// public/js/sortable-dnd.js#boardSortableOpts, components/board-dnd.css):
// Plot-Werkstatt, Ideen-Board und Recherche-Status ziehen gleich — dieselben
// Sortable-Optionen, derselbe Drag-Zustand, dieselbe Optik.
//
// Geprueft wird:
//   1. Jede SortableJS-Instanz in public/js laeuft ueber `boardSortableOpts` —
//      ausser den Baum-/Listen-Sortierern (TREE_SORTABLES), die keine Karten
//      zwischen Zellen ziehen.
//   2. Kein Board setzt eigene `chosenClass`/`ghostClass`/`dragClass` und keine
//      eigene <body>-Klasse fuer den Drag-Zustand.
//   3. Die Zustandsklassen `.board-dnd-*` haben nur in board-dnd.css Regeln,
//      und kein CSS kennt eine andere `*-dnd-active`-Klasse.
//   4. Jeder Container, an dem `boardSortableOpts` haengt, traegt im Markup
//      `board-dnd-zone` (sonst fehlt ihm die Drop-Zone im Drag).
//   6. In der Zelle stehen nur Karten (`<template x-for>`): alles andere verschiebt
//      den Index beim Ablegen.
//   5. Kein natives HTML5-Drag an Elementen (`draggable`, `dragstart`) — der
//      naheliegende Umweg am Kern vorbei. Ausnahme: Datei-Drop aus dem
//      Betriebssystem (file-drop.js) zieht keine Elemente der App.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INDEX_HTML, JS_DIR, PARTIALS_DIR, assertNoStale, cssSources, htmlElements, lineOf, rel, stripHtmlComments, styledOutside, walk,
} from './_helpers/scan.mjs';

const CORE = 'public/js/sortable-dnd.js';
const BOARD_CSS = 'public/css/components/board-dnd.css';

// Sortierer ohne Karten-Board: Buchorganizer (Kapitel und Abschnitte),
// Motiv-Baum und die Bände einer Buchreihe. Sie sortieren (verschachtelte)
// Listen, keine Zellen.
const TREE_SORTABLES = new Set([
  'public/js/book-organizer/dnd.js',
  'public/js/book/motiv/dnd.js',
  'public/js/book/book-settings/series.js',
]);

// Sortable-Container je Board: der Selektor, mit dem das Board seine Zellen
// sucht, und die Klasse der Zelle im Markup.
const ZONES = [
  { attr: 'data-plot-cell', cls: 'plot-beats' },
  { attr: 'data-idee-status-cell', cls: 'ideen-board-cell' },
  { attr: 'data-ideen-dnd', cls: 'ideen-dnd-list' },
  { attr: 'data-research-status-cell', cls: 'research-status-cell' },
];

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('jede Karten-Board-Sortable laeuft ueber boardSortableOpts', () => {
  const bad = [];
  for (const f of walk(JS_DIR, '.js')) {
    const r = rel(f);
    if (r === CORE || TREE_SORTABLES.has(r)) continue;
    const src = stripComments(readFileSync(f, 'utf8'));
    if (!/new Sortable\(/.test(src)) continue;
    if (!/boardSortableOpts\(/.test(src)) bad.push(`${r}: new Sortable ohne boardSortableOpts`);
    for (const k of ['chosenClass', 'ghostClass', 'dragClass']) {
      if (new RegExp(`\\b${k}\\s*:`).test(src)) bad.push(`${r}: eigene ${k}`);
    }
    if (/classList\.(add|toggle)\(['"][\w-]*dnd-active/.test(src)) bad.push(`${r}: eigene <body>-Drag-Klasse`);
  }
  assert.deepEqual(bad, [], `Board-Drag nicht ueber den Kern:\n  ${bad.join('\n  ')}`);
});

test('Board-Drag-Optik nur in board-dnd.css, keine fremde *-dnd-active-Klasse', () => {
  const bad = [];
  for (const hit of styledOutside({ pattern: /\.board-dnd-(ghost|chosen|dragging|zone)\b/, owners: [BOARD_CSS] })) {
    bad.push(`${hit}: Regel auf .board-dnd-*`);
  }
  for (const { rel: r, text } of cssSources()) {
    if (r === BOARD_CSS) continue;
    for (const m of text.matchAll(/\.([\w-]*dnd-active)\b/g)) {
      if (m[1] !== 'board-dnd-active') bad.push(`${r}:${lineOf(text, m.index)}: .${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], `Board-Drag-Optik ausserhalb von ${BOARD_CSS}:\n  ${bad.join('\n  ')}`);
});

test('jede Board-Zelle traegt board-dnd-zone', () => {
  const html = walk(PARTIALS_DIR, '.html').map(f => [rel(f), readFileSync(f, 'utf8')]);
  const bad = [];
  for (const { attr, cls } of ZONES) {
    const tags = html.flatMap(([r, src]) => [...src.matchAll(new RegExp(`<[a-z]+[^>]*\\b:?${attr}\\b[^>]*>`, 'g'))]
      .map(m => [r, m[0]]));
    assert.ok(tags.length > 0, `kein Markup mit ${attr} gefunden`);
    for (const [r, tag] of tags) {
      const classAttr = tag.match(/\sclass="([^"]*)"/)?.[1] || '';
      if (!classAttr.split(/\s+/).includes(cls)) continue;
      if (!classAttr.split(/\s+/).includes('board-dnd-zone')) bad.push(`${r}: ${cls} ohne board-dnd-zone`);
    }
  }
  assert.deepEqual(bad, [], bad.join('\n'));
});

test('in der Board-Zelle stehen nur Karten', () => {
  const allow = { 'ideen-board-folded': 'Zaehler «+N» hinter der letzten Karte, verschiebt keinen Index' };
  const els = walk(PARTIALS_DIR, '.html').flatMap(f => htmlElements(stripHtmlComments(readFileSync(f, 'utf8'))).map(e => Object.assign(e, { at: `${rel(f)}:${e.line}` })));
  const inZone = els.filter(e => e.parent?.cls.includes('board-dnd-zone'));
  assert.ok(inZone.length >= 6, 'keine Zellen gefunden');
  const seen = new Set();
  const bad = inZone.filter(e => !(e.tag === 'template' && /\sx-for=/.test(e.attrs)))
    .filter(e => { const k = e.cls.find(c => allow[c]); if (k) seen.add(k); return !k; })
    .map(e => `${e.at}  <${e.tag} class="${e.cls.join(' ')}">`);
  assert.deepEqual(bad, [], `gehoert neben die Zelle (docs/design/boards.md):\n${bad.join('\n')}`);
  assertNoStale(allow, seen);
});

// Native Drag-Quellen in der App. Datei-Drop (`drop`/`dragover` auf einer
// Ablageflaeche) ist keine Drag-QUELLE und darum hier nicht erfasst.
test('kein natives HTML5-Drag an Elementen', () => {
  const files = [
    ...walk(JS_DIR, '.js'),
    ...walk(PARTIALS_DIR, '.html'),
    INDEX_HTML,
  ];
  // Text-Verschieben im contenteditable ist kein Element-Drag: der Editor merkt
  // sich per dragstart/dragend nur, dass ein Drop von innen kommt, damit
  // `_onEditDrop` ihn nicht als Ablegen von aussen (Bilddatei, fremdes Markup)
  // behandelt (edit/input.js).
  // Die Ablage kopiert Passagen zwischen Text und Leiste: Ziel ist eine
  // Caret-Stelle im contenteditable bzw. eine fremde Markierung als Quelle, keine
  // Board-Zelle — das kann SortableJS nicht (docs/ablage.md).
  // Die Bubble-Toolbar hört nur zu: sie blendet sich aus, solange Text gezogen wird.
  const DRAGSTART_EXEMPT = new Set([
    'public/js/editor/notebook/toolbar/bubble-gesture.js',
    'public/partials/editor-body-edit.html', 'public/partials/ablage-panel.html',
    'public/partials/ablage-list.html', 'public/js/ablage/ablage-transfer.js',
  ]);
  const DRAGGABLE_EXEMPT = new Set(['public/partials/ablage-list.html']);
  const bad = [];
  for (const f of files) {
    const r = rel(f);
    const src = r.endsWith('.js') ? stripComments(readFileSync(f, 'utf8')) : stripHtmlComments(readFileSync(f, 'utf8'));
    if (!DRAGGABLE_EXEMPT.has(r) && /\s:?draggable=["']?(true|\{)/.test(src)) bad.push(`${r}: draggable-Attribut`);
    if (/\.draggable\s*=\s*true/.test(src)) bad.push(`${r}: el.draggable = true`);
    if (!DRAGSTART_EXEMPT.has(r) && /@dragstart\b|x-on:dragstart\b|['"]dragstart['"]/.test(src)) bad.push(`${r}: dragstart-Listener`);
  }
  assert.deepEqual(bad, [], `Natives Drag statt SortableJS-Kern (sortable-dnd.js):\n  ${bad.join('\n  ')}`);
});
