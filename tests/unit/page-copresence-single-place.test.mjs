// Gate für «Mitschreibende im Abschnitt» (DESIGN.md, public/js/page-copresence.js):
// wer ausser mir gerade denselben Abschnitt bearbeitet, entsteht ausschliesslich
// in der Direktive `x-page-copresence`, die Optik steht ausschliesslich in
// components/page-copresence.css.
//
// Geprüft wird:
//   1. Kein Markup (Partials, index.html, Browser-JS ausser page-copresence.js)
//      baut `page-copresence` oder seine Innenteile von Hand.
//   2. Jedes `x-page-copresence`-Element ist leer — den Inhalt schreibt die Direktive.
//   3. Ausserhalb von page-copresence.css stylt keine Regel die Innenteile.
//   4. `coEditors` zählt nur andere User, je Konto einmal.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, assertStyledOnlyIn, htmlFiles, lineOf, rel, walk } from './_helpers/scan.mjs';
import { coEditors } from '../../public/js/page-copresence.js';

const CORE_JS = 'public/js/page-copresence.js';
const CORE_CSS = 'public/css/components/page-copresence.css';

const markupFiles = [...htmlFiles(), ...walk(JS_DIR, '.js')].filter(f => rel(f) !== CORE_JS);

test('Mitschreibende nur über x-page-copresence, kein handgebautes Markup', () => {
  const bad = [];
  for (const f of markupFiles) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/class(?:Name)?\s*=\s*["'`][^"'`]*\bpage-copresence(?:__[\w-]+)?\b(?!-)/g)) {
      bad.push(`${rel(f)}:${lineOf(src, m.index)}`);
    }
  }
  assert.deepEqual(bad, [], `page-copresence von Hand gebaut — <span x-page-copresence="pageId"></span> verwenden:\n  ${bad.join('\n  ')}`);
});

test('x-page-copresence-Elemente sind leer', () => {
  const bad = [];
  let seen = 0;
  for (const f of markupFiles.filter(p => p.endsWith('.html'))) {
    const src = readFileSync(f, 'utf8');
    const attrs = `(?:[^>"']|"[^"]*"|'[^']*')*`;
    const re = new RegExp(`<(\\w+)\\b${attrs}\\bx-page-copresence=${attrs}>([\\s\\S]*?)<\\/\\1>`, 'g');
    for (const m of src.matchAll(re)) {
      seen++;
      if (m[2].trim()) bad.push(`${rel(f)}:${lineOf(src, m.index)}`);
    }
  }
  assert.ok(seen >= 2, 'Notebook-Kopf und Bucheditor-Abschnittskopf tragen x-page-copresence');
  assert.deepEqual(bad, [], `x-page-copresence mit Inhalt — Element leer lassen:\n  ${bad.join('\n  ')}`);
});

test('Optik nur in page-copresence.css', () => {
  assertStyledOnlyIn({
    pattern: /\.page-copresence\b/, owners: [CORE_CSS],
    message: `page-copresence ausserhalb von ${CORE_CSS} gestylt`,
  });
});

test('coEditors: ohne eigene Geräte, je Konto einmal, Reihenfolge der Rows', () => {
  const rows = [
    { user_email: 'me@x', is_self: true },
    { user_email: 'anna@x', user_display_name: 'Anna', is_self: false },
    { user_email: 'ANNA@x', is_self: false },
    { user_email: 'ben@x', is_self: false },
    null,
  ];
  assert.deepEqual(coEditors(rows), [
    { email: 'anna@x', name: 'Anna' },
    { email: 'ben@x', name: 'ben@x' },
  ]);
  assert.deepEqual(coEditors(undefined), []);
});
