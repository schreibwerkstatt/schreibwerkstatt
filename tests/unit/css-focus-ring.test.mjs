// Fokus-Gate: wer die Browser-Outline abschaltet, liefert ein Ersatzsignal.
//
// WARUM: `outline: none` + Hover-Toenung sieht beim Klicken richtig aus und
// laesst Tastatur-Nutzer blind — der Hover-Hintergrund erscheint bei Tab-Fokus
// nicht oder ist von der Auswahl nicht zu unterscheiden. Regel (DESIGN.md
// „Focus-Visible", css/CLAUDE.md): jede Regel mit `outline: none|0` setzt im
// SELBEN Block entweder den Fokus-Ring (`var(--focus-ring)`) oder — bei
// Eingabefeldern — den Fokus-Rahmen (`var(--color-border-focus)`, >= 3:1).
// Schreibflaechen, bei denen der Caret das Signal ist, stehen begruendet in ALLOW.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertNoStale, cssSources, lineOf, stripCssComments } from './_helpers/scan.mjs';

// share/ hat ein eigenes Token-Universum (--share-*), ohne --focus-ring.
const EXCLUDED = ['css/share/', 'css/share.css'];

// `datei|selektor` → Begruendung. Nur Schreibflaechen und Felder, die als Text
// im Satzspiegel stehen: der blinkende Caret ist dort das Fokus-Signal, ein Ring
// um den Text waere laut und braeche den Gleichlauf mit der Leseansicht.
const ALLOW = new Map([
  ['css/editor/focus/focus-mode.css|.focus-editor__content', 'Focus-Editor-Schreibflaeche (contenteditable), Caret ist das Signal'],
  ['css/editor/book/book-editor.css|.book-editor-page-body', 'Bucheditor-Schreibflaeche (contenteditable), Caret ist das Signal'],
  ['css/editor/book/book-editor.css|.book-editor-page-body[contenteditable="true"]:focus-visible', 'Bucheditor-Schreibflaeche: Toenung + Caret'],
  ['css/editor/book/book-editor-head.css|.book-editor-head__field', 'Bucheditor-Kopffelder im Satzspiegel (Dachzeile/Titel/Lead), Toenung + Caret'],
  ['css/page/page-view.css|.page-content-view--editing', 'Notebook-Edit-Modus: Rail links + Toenung markieren die Schreibflaeche'],
  ['css/entities/figur-werkstatt.css|.werkstatt-mindmap jmnode .jsmind-editor', 'Mindmap-Knoten im Bearbeiten: Akzent-Rahmen am Knoten (.is-editing) + Caret, ein Ring im Knoten verdoppelte den Rahmen'],
  ['css/editor/notebook/page-head.css|.page-head .page-head__input:focus', 'Abschnittstitel im Blatt: Toenung + Caret, Ring braeche den Gleichlauf mit der Leseansicht'],
]);

const SIGNAL_RE = /var\(--(focus-ring|color-border-focus)\b/;
const OFF_RE = /(?<![\w-])outline\s*:\s*(none|0)\s*(!important)?\s*(;|$)/;

export function outlineOffBlocks(src) {
  const css = stripCssComments(src);
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!OFF_RE.test(m[2])) continue;
    const selector = m[1].trim().replace(/\s+/g, ' ');
    out.push({ selector, ok: SIGNAL_RE.test(m[2]), line: lineOf(css, m.index + m[0].indexOf('{')) });
  }
  return out;
}

test('outline: none nur mit Ersatz-Fokussignal (--focus-ring / --color-border-focus)', () => {
  const fails = [];
  const used = new Set();
  for (const { rel, raw } of cssSources()) {
    const r = rel.slice('public/'.length);
    if (EXCLUDED.some((e) => r.startsWith(e))) continue;
    for (const b of outlineOffBlocks(raw)) {
      if (b.ok) continue;
      const key = `${r}|${b.selector}`;
      if (ALLOW.has(key)) { used.add(key); continue; }
      fails.push(`${r}:${b.line} „${b.selector}" — outline: none ohne Ersatz. ` +
        `:focus-visible { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset[-inset]); } ` +
        `bzw. Eingabefeld: border-color: var(--color-border-focus)`);
    }
  }
  assert.equal(fails.length, 0, `Fokus-Signal fehlt:\n  ${fails.join('\n  ')}`);
  assertNoStale(ALLOW, used, 'ALLOW');
});
