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
import { readFileSync } from 'node:fs';
import { assertNoStale, cssSources, htmlFiles, lineOf, rel, stripCssComments, stripHtmlComments } from './_helpers/scan.mjs';

// share/ hat ein eigenes Token-Universum (--share-*), ohne --focus-ring.
const EXCLUDED = ['css/share/', 'css/share.css'];

// `datei|selektor` → Begruendung. Schreibflaechen und Felder, die als Text
// im Satzspiegel stehen: der blinkende Caret ist dort das Fokus-Signal, ein Ring
// um den Text waere laut und braeche den Gleichlauf mit der Leseansicht.
// Dazu Scroll-Bereiche, deren Ring die umgebende Leiste zeichnet.
const ALLOW = new Map([
  ['css/editor/focus/focus-mode.css|.focus-editor__content', 'Focus-Editor-Schreibflaeche (contenteditable), Caret ist das Signal'],
  ['css/editor/book/book-editor.css|.book-editor-page-body', 'Bucheditor-Schreibflaeche (contenteditable), Caret ist das Signal'],
  ['css/editor/book/book-editor.css|.book-editor-page-body[contenteditable="true"]:focus-visible', 'Bucheditor-Schreibflaeche: Toenung + Caret'],
  ['css/editor/book/book-editor-head.css|.book-editor-head__field', 'Bucheditor-Kopffelder im Satzspiegel (Dachzeile/Titel/Lead), Toenung + Caret'],
  ['css/page/page-view.css|.page-content-view--editing', 'Notebook-Edit-Modus: Rail links + Toenung markieren die Schreibflaeche'],
  ['css/entities/figur-werkstatt.css|.werkstatt-mindmap jmnode .jsmind-editor', 'Mindmap-Knoten im Bearbeiten: Akzent-Rahmen am Knoten (.is-editing) + Caret, ein Ring im Knoten verdoppelte den Rahmen'],
  ['css/editor/notebook/page-head.css|.page-head .page-head__input:focus', 'Abschnittstitel im Blatt: Toenung + Caret, Ring braeche den Gleichlauf mit der Leseansicht'],
  ['css/layout/base.css|.layout-main:focus-visible', 'Nur Sprungziel des Skip-Links (tabindex=-1), kein Bedienelement'],
  ['css/layout/aside-split.css|.aside-split-aside > .aside-split-scroll:focus-visible', 'Ring steht per :has() um die ganze Leiste (Regel direkt darueber)'],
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

// Flaechen und Zeilen, die per tabindex in die Tab-Reihenfolge kommen (kein Knopf,
// Link oder Feld), brauchen einen eigenen Ring: der Browser-Rahmen ist schwarz und
// klebt am Inhalt. Sammelregel: layout/base.css «Fokussierbare Flaechen».
const AREA_ALLOW = new Map([
  ['public/partials/editor-findings.html|finding-original', 'Lektorat ist stabilisiert (docs/stabilisiert.md), Ring nur auf Auftrag'],
]);

test('Fläche mit tabindex in den Partials hat eine :focus-visible-Regel', () => {
  const ringed = new Set();
  for (const { raw } of cssSources()) {
    for (const m of stripCssComments(raw).matchAll(/([^{}]+)\{/g)) {
      for (const s of m[1].split(',')) {
        // Nur das Element, das selbst den Fokus hat (Klassen direkt vor :focus-visible).
        for (const f of s.matchAll(/((?:[.#][\w-]+)+)(?:\[[^\]]*\]|:not\([^)]*\))*:focus-visible/g)) {
          for (const c of f[1].matchAll(/[.#]([\w-]+)/g)) ringed.add(c[1]);
        }
      }
    }
  }
  const fails = [];
  const used = new Set();
  let seen = 0;
  for (const file of htmlFiles()) {
    const raw = stripHtmlComments(readFileSync(file, 'utf8'));
    for (const m of raw.matchAll(/<([a-z][\w-]*)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
      if (/^(button|input|select|textarea|a)$/.test(m[1])) continue;
      const tab = m[2].match(/(?:^|\s):?tabindex="([^"]*)"/);
      if (!tab || !/(^|[^-\w])0\b/.test(tab[1])) continue;
      seen++;
      const names = (m[2].match(/(?:^|\s)class="([^"]*)"/)?.[1] || '').split(/\s+/).filter(Boolean);
      if (names.some((n) => ringed.has(n))) continue;
      const key = `${rel(file)}|${names[0]}`;
      if (AREA_ALLOW.has(key)) { used.add(key); continue; }
      fails.push(`${rel(file)}:${lineOf(raw, m.index)} <${m[1]} class="${names.join(' ')}">`);
    }
  }
  assert.ok(seen > 10, 'Scan findet Flächen mit tabindex');
  assert.equal(fails.length, 0, `Fokus-Ring fehlt (Klasse in layout/base.css aufnehmen):\n  ${fails.join('\n  ')}`);
  assertNoStale(AREA_ALLOW, used, 'AREA_ALLOW');
});
