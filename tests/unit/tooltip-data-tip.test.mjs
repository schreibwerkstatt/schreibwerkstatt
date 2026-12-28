// Gate fuer Tooltips (DESIGN.md «Sofort-Tooltip (data-tip)»): Wert- und
// Erklaerungs-Tooltips laufen ueber `data-tip` (sofort, geteilter Layer), nicht
// ueber natives `title=` (~500 ms Verzoegerung). Ein `title` ist nur neben einem
// `data-tip` am selben Element erlaubt (Screenreader-Hinweis zusaetzlich).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const PARTIALS = join(ROOT, 'public/partials');
const files = [...readdirSync(PARTIALS).filter((f) => f.endsWith('.html')).map((f) => join(PARTIALS, f)),
  join(ROOT, 'public/index.html')];

test('title= nur neben data-tip', () => {
  const bad = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of src.matchAll(/<(?!title\b)[a-z][\w-]*\b[^>]*?(?<![\w-])(?::|x-bind:)?title="[^>]*>/gs)) {
      const tag = m[0];
      if (!/(?<![\w-])(?::|x-bind:)?data-tip=/.test(tag)) bad.push(`${f.replace(ROOT, '')}: ${tag.slice(0, 100).replace(/\s+/g, ' ')}`);
    }
  }
  assert.deepEqual(bad, [], 'Tooltip ueber natives title — `:data-tip` setzen:\n' + bad.join('\n'));
});

// Jeder Icon-only-Knopf traegt sein Label im Tooltip (DESIGN.md «Action-Icon-
// Library»): auch Entfernen-Kreuze an Chips, Toasts und Dialoge, nicht nur die
// Aktionen im Kartenkopf (die prueft action-icons-tripwire.test.mjs).
const JS_ROOT = join(ROOT, 'public/js');
const jsFiles = readdirSync(JS_ROOT, { recursive: true })
  .filter((f) => /\.m?js$/.test(f) && !/(^|\/)vendor\//.test(f)).map((f) => join(JS_ROOT, f));

function iconOnlyButtons(src) {
  const clean = src.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
  const out = [];
  for (const m of clean.matchAll(/<button\b((?:"[^"]*"|[^>"])*)>([\s\S]*?)<\/button>/g)) {
    const [, attrs, inner] = m;
    if (!/<svg\b/.test(inner)) continue;
    const rest = inner.replace(/<svg\b[\s\S]*?<\/svg>/g, '');
    if (/x-text|x-html|\$\{/.test(rest) || /\p{L}{2}/u.test(rest.replace(/<[^>]*>/g, ''))) continue;
    out.push({ attrs, line: clean.slice(0, m.index).split('\n').length });
  }
  return out;
}

test('Icon-only-Knoepfe tragen data-tip', () => {
  const bad = [];
  let seen = 0;
  for (const f of [...files, ...jsFiles]) {
    for (const b of iconOnlyButtons(readFileSync(f, 'utf8'))) {
      seen++;
      if (!/(?<![\w-])(?::|x-bind:)?data-tip\s*=/.test(b.attrs)) bad.push(`${f.replace(ROOT, '')}:${b.line}`);
    }
  }
  assert.ok(seen > 200, `Scanner findet kaum Icon-Knoepfe (${seen}) — Muster pruefen`);
  assert.deepEqual(bad, [], 'Icon-only-Knopf ohne Tooltip — `:data-tip` neben `aria-label` setzen:\n' + bad.join('\n'));
});

// Ausloesende Knoepfe sitzen auch in Toasts, Bannern und der Befehlspalette:
// laege der Tooltip darunter, verdeckte ihn der Rand seines eigenen Traegers.
test('Tooltip-Layer liegt ueber jeder Ebene mit Knoepfen', () => {
  const css = readFileSync(join(ROOT, 'public/css/tokens/scale.css'), 'utf8');
  const z = Object.fromEntries([...css.matchAll(/--z-([\w-]+):\s*(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  for (const name of Object.keys(z).filter((n) => n !== 'tooltip' && n !== 'boss-screen')) {
    assert.ok(z.tooltip > z[name], `--z-tooltip (${z.tooltip}) muss ueber --z-${name} (${z[name]}) liegen`);
  }
  assert.ok(z.tooltip < z['boss-screen'], 'der Privacy-Vorhang deckt auch Tooltips');
});
