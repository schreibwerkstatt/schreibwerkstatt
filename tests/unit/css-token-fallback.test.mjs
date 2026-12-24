// Fallback eines globalen Tokens = sein echter Wert ([public/css/CLAUDE.md]
// "Abstaende kommen aus der Token-Skala", DESIGN.md "Token-Pflicht").
//
// `var(--space-md, 16px)` liest sich wie "16 px" — der Token ist aber 12 px.
// Im App-Kontext wirkt der Fallback nie (tokens.css laedt immer), er luegt nur.
// In Dateien, die auch ausserhalb der App-Shell laden (manuscript-content.css im
// Share-Reader, der tokens/typography.css NICHT laedt), wird er dagegen
// wirksam — dann zeigt dieselbe Regel auf zwei Oberflaechen zwei Werte.
//
// Regel: ein literaler Fallback auf einen Token aus public/css/tokens/ muss
// exakt dem aufgeloesten Token-Wert entsprechen. Wer einen kontextabhaengigen
// Wert braucht, mappt ihn ueber eine Bruecken-Variable (--mc-*, --dock-*), deren
// Fallback hier nicht geprueft wird.
//
// Nicht geprueft: Tokens mit mehreren Werten (Dark-Theme, Media-Query) und
// verschachtelte Fallbacks (`var(--a, var(--b))`) — dort gibt es keinen einen
// "echten" Wert zum Vergleichen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const CSS_DIR = join(REPO_ROOT, 'public', 'css');
const TOKENS_DIR = join(CSS_DIR, 'tokens');
const rel = (p) => relative(join(REPO_ROOT, 'public'), p).split('\\').join('/');

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'vendor') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

function tokenDefinitions() {
  const defs = new Map();
  for (const file of walk(TOKENS_DIR)) {
    const src = stripComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
      if (!defs.has(m[1])) defs.set(m[1], new Set());
      defs.get(m[1]).add(m[2].trim().replace(/\s+/g, ' '));
    }
  }
  return defs;
}

function resolve(value, defs, depth = 0) {
  if (depth > 8) return null;
  let unresolved = false;
  const out = value.replace(/var\((--[\w-]+)\)/g, (_, name) => {
    const d = defs.get(name);
    if (!d || d.size !== 1) { unresolved = true; return '?'; }
    const r = resolve([...d][0], defs, depth + 1);
    if (r === null) unresolved = true;
    return r ?? '?';
  });
  return unresolved ? null : out;
}

// Literaler Fallback: eine oder mehrere Laengen/Zahlen, kein var()/calc().
const FALLBACK_RE = /var\((--[\w-]+)\s*,\s*(-?\d*\.?\d+(?:px|rem|em|%)?(?:\s+-?\d*\.?\d+(?:px|rem|em|%)?)*)\s*\)/g;

test('Fallback eines globalen Tokens entspricht seinem echten Wert', () => {
  const defs = tokenDefinitions();
  const violations = [];

  for (const file of walk(CSS_DIR)) {
    if (file.startsWith(TOKENS_DIR)) continue;
    const src = stripComments(readFileSync(file, 'utf8'));
    for (const m of src.matchAll(FALLBACK_RE)) {
      const [, name, fallback] = m;
      const d = defs.get(name);
      if (!d || d.size !== 1) continue;
      const real = resolve([...d][0], defs);
      if (real === null || real === fallback.replace(/\s+/g, ' ')) continue;
      const line = src.slice(0, m.index).split('\n').length;
      violations.push(`${rel(file)}:${line}: ${m[0]} — ${name} ist ${real}`);
    }
  }

  assert.equal(
    violations.length,
    0,
    `Fallback weicht vom Token ab (Fallback streichen oder ueber eine Bruecken-Variable mappen):\n  ${violations.join('\n  ')}`,
  );
});
