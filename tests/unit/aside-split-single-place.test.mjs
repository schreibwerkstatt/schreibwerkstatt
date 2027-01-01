// Split mit Leiste an genau einem Ort (DESIGN.md „Split mit Leiste").
//
// Hauptinhalt links, klebende Leiste rechts gab es fünfmal, viermal anders
// gebaut: eigene Spaltenbreite, eigener Abstand, Höhendeckel mal an der Leiste,
// mal nur am inneren Verlauf — dort lief die Leiste auf niedrigen Bildschirmen
// über den Viewport, und ihr Eingabefeld war erst am Seitenende erreichbar.
// Die Geometrie steht deshalb nur in layout/aside-split.css; Konsumenten setzen
// `--aside-w` am Split-Element.
//
// Geprüft wird die Form, an der ein Nachbau zu erkennen ist:
//   1. eine klebende Spalte mit Viewport-Höhendeckel (`position: sticky` +
//      `max-height: …vh`) steht nur in aside-split.css oder — für den
//      Seitenbaum — in twocolumn.css;
//   2. `.aside-split*`-Klassen bekommen ihre Geometrie nirgends sonst;
//   3. die Layout-Dateien kennen keine Karten-IDs (eine neue Leistenkarte
//      markiert sich selbst mit `.aside-split-aside`, statt in twocolumn.css
//      nachgetragen zu werden);
//   4. die drei Bereiche heissen überall gleich: Seitenbaum (`sidebar`),
//      Hauptbereich (`main`), Leiste (`aside`) — DESIGN.md „Die drei Bereiche".

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { cssRules, cssSources, lineOf, rel, REPO_ROOT, walk } from './_helpers/scan.mjs';

const HOME = 'public/css/layout/aside-split.css';
const STICKY_COLUMN_OWNERS = new Set([HOME, 'public/css/layout/twocolumn.css']);
// Bucheditor: Dreispalten-Raster Inhaltsverzeichnis | Stream | Kommentarschiene
// (docs/book-editor.md) — eine Vollbild-Arbeitsfläche mit eigener Geometrie,
// keine Leiste neben einem Hauptinhalt.
const STICKY_COLUMN_EXCEPTIONS = new Set([
  'public/css/editor/book/book-editor.css|.book-editor-outline',
]);
// Share-Reader: eigenes Token-Set, pre-auth, ohne App-Layout (docs/share-link.md).
const EXCLUDED = ['public/css/share/', 'public/css/share.css'];

// Innerste `selektor { deklarationen }`-Blöcke je Datei (Kommentare entfernt).
const FILES = cssSources({ exclude: EXCLUDED }).map(s => ({ file: s.rel, rules: cssRules(s.text) }));

test('aside-split.css existiert und trägt die Leisten-Geometrie', () => {
  const home = FILES.find(f => f.file === HOME);
  assert.ok(home, `${HOME} fehlt`);
  const b = home.rules;
  assert.ok(b.some(x => /\.aside-split--on\b/.test(x.selector) && /grid-template-columns/.test(x.body)));
  assert.ok(b.some(x => /\.aside-split-aside\b/.test(x.selector) && /position:\s*sticky/.test(x.body)));
});

test('Klebende Spalte mit Viewport-Deckel nur in aside-split.css / twocolumn.css', () => {
  const hits = [];
  for (const { file, rules } of FILES) {
    if (STICKY_COLUMN_OWNERS.has(file)) continue;
    for (const { selector, body } of rules) {
      if (STICKY_COLUMN_EXCEPTIONS.has(`${file}|${selector}`)) continue;
      if (/position:\s*sticky/.test(body) && /max-height:[^;]*\d+d?vh/.test(body)) {
        hits.push(`${file}: ${selector}`);
      }
    }
  }
  assert.deepEqual(hits, [],
    'Klebende Spalte nachgebaut — Leiste über `.aside-split` + `.aside-split-aside` ' +
    `(layout/aside-split.css), Breite per --aside-w am Split:\n  ${hits.join('\n  ')}`);
});

test('.aside-split*-Geometrie nur in aside-split.css', () => {
  const GEOMETRY = /(grid-template-columns|position:\s*sticky|max-height|overflow-y)/;
  const hits = [];
  for (const { file, rules } of FILES) {
    if (file === HOME) continue;
    for (const { selector, body } of rules) {
      if (/\.aside-split/.test(selector) && GEOMETRY.test(body)) hits.push(`${file}: ${selector}`);
    }
  }
  assert.deepEqual(hits, [],
    'Leisten-Geometrie ausserhalb von aside-split.css — stattdessen --aside-w ' +
    `am Split-Element setzen:\n  ${hits.join('\n  ')}`);
});

test('Layout-Dateien kennen keine Karten-IDs', () => {
  const hits = [];
  for (const { file, rules } of FILES) {
    if (!file.startsWith('public/css/layout/')) continue;
    for (const { selector } of rules) {
      if (/#[\w-]+-card\b/.test(selector)) hits.push(`${file}: ${selector}`);
    }
  }
  assert.deepEqual(hits, [],
    'Karte in einer Layout-Datei verdrahtet — die Karte markiert sich mit ' +
    `.aside-split-aside / .aside-split-scroll:\n  ${hits.join('\n  ')}`);
});

test('Die drei Bereiche heissen überall gleich', () => {
  // Zweitnamen → Name. UI-Texte (i18n) und Palette-Suchwörter sind keine interne Benennung.
  const NAMES = [
    [/Seitenleiste/g, '«Seitenbaum» (bzw. «Leiste» / «Kommentarleiste»)'],
    // Nur das deutsche Wort im Text, nicht der Code-Name (`sidebarMode`, `closeSidebarDrawer`).
    [/(?<![\w$.#])Sidebars?\b(?!\()/g, '«Seitenbaum»'],
    [/Abschnittsbaum/g, '«Seitenbaum»'],
    [/Hauptspalte/g, '«Hauptbereich»'],
    [/rechtes Panel/g, '«Leiste»'],
  ];
  // Diese Datei, das UI-Verzeichnis (nennt die Zweitnamen als verboten), gelaufene Migrationen.
  const SKIP = new Set(['tests/unit/aside-split-single-place.test.mjs', 'scripts/ui-wortschatz.js', 'db/migrations.js']);
  const skipDirs = ['vendor', 'i18n', 'node_modules', '.tmp', 'migrations'];
  const files = ['public', 'docs', 'lib', 'routes', 'db', 'tests', 'scripts']
    .flatMap(d => walk(join(REPO_ROOT, d), { ext: /\.(?:js|mjs|css|html|md)$/, skipDirs }))
    .concat(join(REPO_ROOT, 'DESIGN.md'), join(REPO_ROOT, 'CLAUDE.md'));
  const hits = [];
  for (const file of files) {
    if (SKIP.has(rel(file))) continue;
    const src = readFileSync(file, 'utf8');
    for (const [re, name] of NAMES) {
      for (const m of src.matchAll(re)) hits.push(`${rel(file)}:${lineOf(src, m.index)} «${m[0]}» → ${name}`);
    }
  }
  assert.deepEqual(hits, [], `Zweitname für einen Bereich (DESIGN.md «Die drei Bereiche»):\n  ${hits.join('\n  ')}`);
});
