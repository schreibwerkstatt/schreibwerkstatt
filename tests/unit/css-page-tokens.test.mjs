// Jede HTML-Seite kennt die Tokens, die ihre Stylesheets benutzen.
//
// WARUM neben css-tokens-defined.test.mjs: jener Gate wirft alle CSS-Dateien in
// einen Topf. Der Share-Reader laedt aber geteilte Bausteine
// (components/manuscript-content.css …) OHNE tokens/typography.css und
// tokens/motion.css — ein nacktes `var(--fw-bold)` ist dort undefiniert, die
// Deklaration faellt still auf den Erbwert (Tabellenkoepfe standen mager).
//
// Regel: ein `var(--x)` ohne Rueckfall braucht eine Definition in den CSS-Dateien
// DIESER Seite (oder eine Laufzeit-Variable aus JS/Partials). Geteilte Bausteine
// tragen darum einen literalen Rueckfall (`var(--fw-bold, 700)`); dass er zum
// Token passt, prueft css-token-fallback.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { INDEX_HTML, JS_DIR, PARTIALS_DIR, PUBLIC_DIR, lineOf, rel, stripCssComments, walk } from './_helpers/scan.mjs';

const css = new Map();
const read = (f) => { if (!css.has(f)) css.set(f, stripCssComments(readFileSync(f, 'utf8'))); return css.get(f); };

function closure(file, seen = new Set()) {
  const f = normalize(file);
  if (seen.has(f) || !existsSync(f)) return seen;
  seen.add(f);
  for (const m of read(f).matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)/g)) closure(join(dirname(f), m[1]), seen);
  return seen;
}

// Laufzeit-Variablen: als String ('--x') oder Bindungs-Schluessel (--x: …) in JS/HTML.
const runtime = new Set();
for (const f of [...walk(JS_DIR, '.js'), ...walk(PARTIALS_DIR, '.html'), INDEX_HTML]) {
  for (const m of readFileSync(f, 'utf8').matchAll(/['"`](--[a-zA-Z][\w-]*)['"`]|(?:^|[;"'`\s{])(--[a-zA-Z][\w-]*)\s*:/g)) runtime.add(m[1] || m[2]);
}

// Regeln fuer den jeweils ANDEREN Kontext treffen auf dieser Seite kein Element.
const isForeign = (selector, isShare) => (isShare
  ? /\.(page-content-view|book-editor)/.test(selector) && !/\.share-/.test(selector)
  : /^\s*\.share-content/.test(selector));

/** Erstes nicht aufloesbares var() in `value`; der Rueckfall zaehlt nur, wenn der Name fehlt. */
function unresolved(value, known) {
  for (let i = value.indexOf('var('); i >= 0; i = value.indexOf('var(', i)) {
    let depth = 0, end = i + 3;
    for (; end < value.length; end++) { if (value[end] === '(') depth++; else if (value[end] === ')' && --depth === 0) break; }
    const inner = value.slice(i + 4, end);
    const comma = inner.indexOf(',');
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    if (!known.has(name)) {
      if (comma < 0) return name;
      const deeper = unresolved(inner.slice(comma + 1), known);
      if (deeper) return deeper;
    }
    i = end;
  }
  return null;
}

const pages = readdirSync(PUBLIC_DIR).filter((f) => f.endsWith('.html')).map((f) => {
  const html = readFileSync(join(PUBLIC_DIR, f), 'utf8');
  return [f, [...html.matchAll(/href="\/?(css\/[^"?]+\.css)/g)].map((m) => join(PUBLIC_DIR, m[1]))];
}).filter(([, links]) => links.length);

test('jede Seite definiert die Tokens ihrer Stylesheets', () => {
  assert.ok(pages.some(([f]) => f === 'share.html') && pages.some(([f]) => f === 'index.html'));
  const hits = new Set();
  for (const [page, links] of pages) {
    const isShare = page.startsWith('share');
    const rules = [];
    const files = new Set();
    for (const l of links) closure(l, files);
    for (const f of files) for (const m of read(f).matchAll(/([^{};]*)\{([^{}]*)\}/g)) {
      if (!isForeign(m[1], isShare)) rules.push([f, m.index + m[1].length, m[2]]);
    }
    const known = new Set(runtime);
    // Farb-Tokens der App stehen auch in JS (Graph, Charts) — im Reader zaehlt das nicht.
    if (isShare) for (const n of known) if (n.startsWith('--color-')) known.delete(n);
    for (const [, , body] of rules) for (const m of body.matchAll(/(?:^|[;\s])(--[a-zA-Z][\w-]*)\s*:/g)) known.add(m[1]);
    for (const [f, at, body] of rules) for (const m of body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)) {
      const name = unresolved(m[2], known);
      if (name) hits.add(`${page}: ${rel(f)}:${lineOf(read(f), at + 1 + m.index)}  ${m[1]}: … ${name}`);
    }
  }
  assert.deepEqual([...hits], [], `Token auf dieser Seite nicht geladen — literalen Rueckfall ergaenzen:\n  ${[...hits].join('\n  ')}`);
});
