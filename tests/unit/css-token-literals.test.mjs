// Gate fuer die Token-Pflicht (DESIGN.md «Token-Pflicht»): Schriftfamilie,
// Schriftstaerke, Opacity, Zeichenabstand und Dauer kommen aus den Tokens, nie
// als Rohwert.
//   font-family     → var(--font-sans|serif|mono) oder inherit
//   font-weight     → var(--fw-*)                      (Zahl verboten)
//   opacity         → var(--opacity-*)                 (0 und 1 erlaubt)
//   letter-spacing  → var(--tracking-caps[-wide])      (positive Rohwerte verboten;
//                     negatives Heading-Tracking, 0/normal/inherit erlaubt)
//   transition/animation-Dauer → var(--duration-*) bzw. var(--transition-*)
//                     (0s erlaubt)
// Der Share-Reader hat eine eigene Tokenwelt (share/theme.css): dort gelten
// --share-fw-* und fuer Abstaende auf der Skala --share-space-*.
//
// Ausgenommen: tokens/ und tokens.css (Definitionen, @font-face-Bereiche).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CSS_DIR as CSS, cssSources } from './_helpers/scan.mjs';

const isTokens = (r) => r === 'public/css/tokens.css' || r.startsWith('public/css/tokens/')
  // Kommentarleiste laeuft auch im Share-Reader (ohne App-Tokens): Werte stehen
  // dort als var(--x, Rueckfall) mit literalem Rueckfall.
  || r === 'public/css/components/comment-rail.css';
const isShare = (r) => r.startsWith('public/css/share/') || r === 'public/css/share.css';
function scan(check) {
  const hits = [];
  for (const { rel: r, text } of cssSources()) {
    if (isTokens(r)) continue;
    const lines = text.split('\n');
    lines.forEach((line, i) => { const why = check(line, r); if (why) hits.push(`${r}:${i + 1}  ${line.trim()}  (${why})`); });
  }
  return hits;
}

test('font-weight nur ueber Tokens', () => {
  const hits = scan((line, r) => /font-weight:\s*\d/.test(line) && (isShare(r) ? '--share-fw-*' : '--fw-*'));
  assert.deepEqual(hits, [], 'Rohe Schriftstaerke:\n' + hits.join('\n'));
});

// Ein ausgeschriebener Stack driftet vom Token weg, und nacktes `monospace`
// loest im Browser die Monospace-Groessen-Eigenheit aus (Schrift 13/16 kleiner).
// Der Share-Reader und der Manuskript-Stream haben eigene Familien-Tokens
// (--share-font-ui, --ms-*).
test('font-family nur ueber Tokens', () => {
  const ok = /^(inherit|var\(--font-(sans|serif|mono)\)|var\(--(share-font-ui|ms-[a-z]+)\b.*)$/;
  const hits = scan((line, r) => {
    if (isShare(r)) return false;
    const m = line.match(/font-family:\s*([^;}]+)/);
    return m && !ok.test(m[1].replace(/\s*!important\s*$/, '').trim()) && '--font-sans / --font-serif / --font-mono';
  });
  assert.deepEqual(hits, [], 'Ausgeschriebene Schriftfamilie:\n' + hits.join('\n'));
});

test('opacity nur ueber Tokens (0/1 erlaubt)', () => {
  const hits = scan((line, r) => {
    if (isShare(r)) return false;
    const m = line.match(/(?:^|[^-\w])opacity:\s*([0-9.]+)/);
    return m && !['0', '1'].includes(m[1]) && '--opacity-*';
  });
  assert.deepEqual(hits, [], 'Rohe Opacity — Stufe aus tokens/motion.css:\n' + hits.join('\n'));
});

test('positiver Zeichenabstand nur ueber Tokens', () => {
  const hits = scan((line, r) => {
    if (isShare(r)) return false;
    const m = line.match(/letter-spacing:\s*([^;}\s]+)/);
    return m && /^\.?\d/.test(m[1]) && m[1] !== '0' && '--tracking-caps / --tracking-caps-wide';
  });
  assert.deepEqual(hits, [], 'Roher Zeichenabstand:\n' + hits.join('\n'));
});

test('Dauern nur ueber Tokens', () => {
  const hits = scan((line, r) => {
    if (isShare(r)) return false;
    const m = line.match(/(?:^|[^-\w])(?:transition|animation)(?:-duration|-delay)?\s*:\s*([^;}]+)/);
    if (!m) return false;
    // Rueckfall `var(--duration-x, 0.2s)`: gilt nur, wo motion.css nicht laedt (Share-Reader).
    const lit = m[1].replace(/var\((--duration-[\w-]+)\s*,[^()]*\)/g, 'var($1)').match(/(?<![\w.(-])(\d*\.?\d+)(ms|s)\b/g) || [];
    return lit.some((x) => parseFloat(x) !== 0) && '--duration-* / --transition-*';
  });
  assert.deepEqual(hits, [], 'Rohe Dauer — Stufe aus tokens/motion.css:\n' + hits.join('\n'));
});

test('Share-Reader: Abstaende auf der Skala nur ueber --share-space-*', () => {
  const theme = readFileSync(join(CSS, 'share/theme.css'), 'utf8');
  const steps = new Set([...theme.matchAll(/--share-space-(\d+):/g)].map((m) => m[1]));
  assert.ok(steps.size >= 8, 'Share-Abstands-Skala fehlt in share/theme.css');
  const hits = scan((line, r) => {
    if (!isShare(r) || r.endsWith('theme.css')) return false;
    const m = line.match(/(?:^|[^-\w])(?:(?:margin|padding)(?:-[a-z-]+)?|gap|row-gap|column-gap)\s*:\s*([^;}]+)/);
    if (!m) return false;
    const raw = [...m[1].matchAll(/(?<![\w.-])(\d+)px\b/g)].map((x) => x[1]).filter((n) => steps.has(n));
    return raw.length > 0 && `--share-space-${raw[0]}`;
  });
  assert.deepEqual(hits, [], 'Roher Abstand auf einer Share-Skalenstufe:\n' + hits.join('\n'));
});
