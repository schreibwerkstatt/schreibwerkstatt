// Gate fuer den Wort-Popover (DESIGN.md „Wort-Popover", Kern
// public/js/word-popover/, Optik components/word-popover.css): jedes Popover an
// einer markierten Textstelle im Editor — LanguageTool-Befund und Live-
// Stilmarkierung — hat genau einen Kern und genau eine Optik.
//
// Geprueft wird:
//   1. Konsumenten bauen den Popover ueber `createWordPopover`; Mount,
//      Position und Schliessen (`positionPopover`, `installDismiss`, …) kommen
//      nur aus word-popover/ — einzige Ausnahme ist der Listen-Popover der
//      Formularfelder (eine Liste aller Befunde, kein Wort als Anker).
//   2. Klassen `word-popover*` werden nur in word-popover.css gestylt; die
//      Konsumenten setzen an ihrer eigenen Klasse hoechstens die Akzentfarbe.
//   3. Die `lt-popover__*`-Klassen sind Haken ohne Stil, bis auf die Befund-
//      Zeilen des Listen-Popovers.
//   4. Der naheliegende Umweg ist zu: kein eigener Tooltip an einer
//      Stilmarkierung (`.style-tip`), keine `popover-anchor.js`-Rechnung in
//      den Konsumenten.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, cssRules, cssSources, declarations, htmlFiles, lineOf, rel, walk, stripJsComments } from './_helpers/scan.mjs';

const CORE_DIR = 'public/js/word-popover/';
const CORE_CSS = 'public/css/components/word-popover.css';
const CONSUMERS = [
  'public/js/cards/editor-spellcheck/popover.js',
  'public/js/cards/editor-style-marks-card.js',
];
// Listen-Popover der Formularfelder: alle Befunde eines Feldes, am Feld statt
// an einem Wort verankert — nimmt Optik, Knoepfe, Mount und Schliessen aus dem
// Kern, aber nicht den Wort-Rahmen.
const LIST_POPOVER = 'public/js/cards/editor-spellcheck/form-controller.js';
// Befund-Zeilen des Listen-Popovers: dessen Geometrie, nicht die des Kerns.
const LT_HOOK_STYLE_ALLOW = /^\.lt-popover__(match|match-head|match-word|match-msg|row-actions)$/;
const ACCENT_PROPS = new Set(['--word-popover-accent', '--word-popover-accent-text']);

const jsFiles = () => walk(JS_DIR, '.js').map(f => ({ rel: rel(f), src: stripJsComments(readFileSync(f, 'utf8')) }));

test('Konsumenten bauen den Popover über createWordPopover', () => {
  for (const file of CONSUMERS) {
    const src = stripJsComments(readFileSync(file, 'utf8'));
    assert.match(src, /\bcreateWordPopover\(/, `${file}: Popover nicht über den Kern gebaut`);
  }
});

test('Mount, Position und Schliessen nur aus word-popover/', () => {
  const bad = [];
  const MECH = /\b(positionPopover|resolvePopoverHost|ensurePositioned|placeVertical|installDismiss)\b/g;
  for (const { rel: file, src } of jsFiles()) {
    if (file.startsWith(CORE_DIR) || file === LIST_POPOVER) continue;
    for (const m of src.matchAll(MECH)) bad.push(`${file}:${lineOf(src, m.index)}  ${m[0]}`);
  }
  assert.deepEqual(bad, [], `Wort-Popover-Mechanik ausserhalb des Kerns:\n  ${bad.join('\n  ')}`);
});

test('word-popover* nur in word-popover.css gestylt; Konsumenten setzen höchstens die Akzentfarbe', () => {
  const bad = [];
  for (const { rel: file, text } of cssSources()) {
    for (const r of cssRules(text)) {
      if (file !== CORE_CSS && r.selectors.some(s => /\.word-popover(?![a-z0-9])/.test(s))) {
        bad.push(`${file}:${r.line}  ${r.selector}  (Kern-Klasse ausserhalb der Optik)`);
      }
      const consumer = r.selectors.some(s => /\.(lt|style)-popover(?![\w-])/.test(s) && !/__/.test(s));
      if (!consumer || file === CORE_CSS) continue;
      for (const { prop, decl } of declarations(r.body)) {
        if (prop.startsWith('--') && !ACCENT_PROPS.has(prop)) bad.push(`${file}:${r.line}  ${r.selector} { ${decl} }`);
      }
    }
  }
  assert.deepEqual(bad, [], `Wort-Popover-Optik nur in ${CORE_CSS}:\n  ${bad.join('\n  ')}`);
});

test('lt-popover__* sind Haken ohne Stil (ausser den Befund-Zeilen des Listen-Popovers)', () => {
  const bad = [];
  for (const { rel: file, text } of cssSources()) {
    for (const r of cssRules(text)) {
      for (const s of r.selectors) {
        for (const m of s.matchAll(/\.lt-popover__[\w-]+/g)) {
          if (!LT_HOOK_STYLE_ALLOW.test(m[0])) bad.push(`${file}:${r.line}  ${s}`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], `Stil auf lt-popover__*-Haken — gehört als word-popover__* in ${CORE_CSS}:\n  ${bad.join('\n  ')}`);
});

test('kein eigener Tooltip an einer Stilmarkierung, keine popover-anchor-Rechnung in den Konsumenten', () => {
  const bad = [];
  for (const { rel: file, src } of jsFiles()) {
    for (const m of src.matchAll(/style-tip\b/g)) bad.push(`${file}:${lineOf(src, m.index)}  ${m[0]}`);
  }
  for (const file of htmlFiles()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/style-tip\b/g)) bad.push(`${rel(file)}:${lineOf(src, m.index)}  ${m[0]}`);
  }
  for (const { rel: file, text } of cssSources()) {
    for (const m of text.matchAll(/\.style-tip\b/g)) bad.push(`${file}:${lineOf(text, m.index)}  ${m[0]}`);
  }
  for (const file of CONSUMERS) {
    const src = stripJsComments(readFileSync(file, 'utf8'));
    if (/popover-anchor\.js/.test(src)) bad.push(`${file}  importiert popover-anchor.js`);
  }
  assert.deepEqual(bad, [], `Umweg am Wort-Popover vorbei:\n  ${bad.join('\n  ')}`);
});
