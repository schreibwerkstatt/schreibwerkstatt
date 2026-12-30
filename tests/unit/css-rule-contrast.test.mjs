// Kontrast der echten Regeln: setzt eine Regel Schrift UND Flaeche, muss das Paar
// WCAG AA erreichen (4.5:1), in Light und Dark.
//
// WARUM neben css-contrast.test.mjs: jener prueft eine feste Liste von
// Token-Paaren. Eine Marke mit `background: --color-subtle; color: --color-muted`
// (1.2:1, unlesbar) steht auf keiner Liste. Hier zaehlt, was im Stylesheet steht.
//
// Gerechnet auf --color-surface als Grund. Ausgelassen: Regeln, deren Farben erst
// am Element feststehen (Karten-Akzent, Verlauf, currentColor).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CSS_DIR, cssSources, lineOf, stripCssComments } from './_helpers/scan.mjs';

const TOKENS = ['colors.css', 'stylemarks.css'].map((f) => stripCssComments(readFileSync(join(CSS_DIR, 'tokens', f), 'utf8'))).join('\n');
const LIGHT = {}, DARK = {};
for (const m of TOKENS.matchAll(/(:root(?:\[data-theme="dark"\])?)\s*\{([^{}]*)\}/g)) {
  const target = m[1] === ':root' ? LIGHT : DARK;
  for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) target[d[1]] = d[2].trim();
}
const THEMES = { light: LIGHT, dark: { ...LIGHT, ...DARK } };

function splitArgs(s) {
  const out = []; let depth = 0, cur = '';
  for (const c of s) { if (c === '(') depth++; if (c === ')') depth--; if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += c; }
  return [...out, cur.trim()];
}

// sRGB ↔ OKLab (Akzente: `oklab(from #hex …)`).
const toLin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGam = (v) => { const c = Math.min(1, Math.max(0, v)); return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055; };
function accent(hex, lift, chroma, floor) {
  const [r, g, b] = color(hex).map((v) => toLin(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = Math.max(floor, 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s + lift);
  const A = (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * chroma;
  const B = (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s) * chroma;
  const l3 = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m3 = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s3 = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3].map((v) => toGam(v) * 255).concat(1);
}

/** Farbe → [r,g,b,a] oder null, wenn sie nicht statisch feststeht. */
function color(raw, map = LIGHT, local = {}, seen = 0) {
  const v = raw.trim().replace(/\s*!important$/, '');
  if (seen > 12) return null;
  if (v === 'transparent') return [0, 0, 0, 0];
  let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) { const h = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]; return [0, 2, 4].map((o) => parseInt(h.slice(o, o + 2), 16)).concat(1); }
  m = v.match(/^rgba?\(([^()]+)\)$/);
  if (m) { const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
  m = v.match(/^var\(([\s\S]*)\)$/);
  if (m) {
    const [name, ...fb] = splitArgs(m[1]);
    const val = local[name] ?? map[name];
    if (val !== undefined) return color(val, map, local, seen + 1);
    // Fehlt der Name, setzt ihn ein Vorfahr — der Rueckfall ist dann nicht der gezeigte Wert.
    return fb.length && !/^--(card-accent|col-accent|sync-accent)$/.test(name) ? color(fb.join(','), map, local, seen + 1) : null;
  }
  m = v.match(/^oklab\(\s*from (#[0-9a-f]+) /i);
  if (m) return accent(m[1], +map['--accent-lift'], +map['--accent-chroma'], +map['--accent-floor']);
  m = v.match(/^color-mix\(in \w+,([\s\S]*)\)$/);
  if (m) {
    const parts = splitArgs(m[1]).map((p) => {
      const pct = p.match(/\s(\d+(?:\.\d+)?%|var\(--[\w-]+\))$/);
      const share = pct && (pct[1].startsWith('var') ? map[pct[1].slice(4, -1)] : pct[1]);
      return [color(pct ? p.slice(0, pct.index) : p, map, local, seen + 1), share ? parseFloat(share) / 100 : null];
    });
    if (parts.length !== 2 || parts.some(([c]) => !c)) return null;
    const p = parts[0][1] ?? 1 - (parts[1][1] ?? 0.5);
    const [a, b] = [parts[0][0], parts[1][0]];
    const alpha = a[3] * p + b[3] * (1 - p);
    return [0, 1, 2].map((k) => (alpha ? (a[k] * a[3] * p + b[k] * b[3] * (1 - p)) / alpha : 0)).concat(alpha);
  }
  return null;
}
const over = (fg, bg) => [0, 1, 2].map((k) => fg[k] * fg[3] + bg[k] * (1 - fg[3])).concat(1);
const lum = ([r, g, b]) => 0.2126 * toLin(r / 255) + 0.7152 * toLin(g / 255) + 0.0722 * toLin(b / 255);
function ratio(fg, bg, map, local) {
  const back = color(bg, map, local), front = color(fg, map, local);
  if (!back || !front || !front[3]) return null;
  const ground = over(back, color('var(--color-surface)', map));
  const a = lum(over(front, ground)), b = lum(ground);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const files = () => cssSources({ exclude: ['public/css/tokens/', 'public/css/share/', 'public/css/share.css'] });

// Bestand unter 4.5:1, Schluessel `datei selektor` — darf nur schrumpfen.
const ALLOW = new Set([
  // Steht auf der Primaerflaeche, nicht auf surface (color-on-primary auf primary: css-contrast).
  'components/buttons-badges.css button.primary .count-badge',
  // Symbol statt Schrift: 3:1 genuegt (WCAG 1.4.11).
  'components/icon-btn.css .icon-btn--ghost.is-active, .icon-btn--ghost[aria-pressed="true"]',
  'components/icon-btn.css .icon-btn--ghost.is-active:hover:not(:disabled), .icon-btn--ghost[aria-pressed="true"]:hover:not(:disabled)',
]);

test('Regel mit Schrift und Flaeche: Kontrast >= 4.5:1 (Light + Dark)', () => {
  const hits = [], seen = new Set();
  let checked = 0;
  for (const { rel: r, text } of files()) for (const m of text.matchAll(/([^{};]*)\{([^{}]*)\}/g)) {
    const decl = Object.fromEntries([...m[2].matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)].map((d) => [d[1], d[2].trim()]));
    const bg = decl['background-color'] || decl.background;
    if (!bg || !decl.color) continue;
    for (const [theme, map] of Object.entries(THEMES)) {
      const c = ratio(decl.color, bg, map, decl);
      if (c === null) continue;
      checked++;
      const key = `${r.slice(11)} ${m[1].trim().replace(/\s+/g, ' ')}`;
      if (c >= 4.5) continue;
      seen.add(key);
      if (!ALLOW.has(key)) hits.push(`${theme} ${c.toFixed(2)}:1  ${r}:${lineOf(text, m.index + m[1].length)}  ${m[1].trim().replace(/\s+/g, ' ')}`);
    }
  }
  assert.ok(checked > 150, `nur ${checked} Paare ausgewertet — Parser pruefen`);
  assert.deepEqual(hits, [], `Schrift zu schwach auf ihrer Flaeche:\n  ${hits.join('\n  ')}`);
  assert.deepEqual([...ALLOW].filter((k) => !seen.has(k)), [], 'Eintrag in ALLOW ist behoben — streichen');
});

// Farbton kommt je Element: jede moegliche Farbe durchrechnen.
test('Ereignistyp-Marke: jede Subtyp-Farbe >= 4.5:1 auf ihrer Toenung', () => {
  const css = files().find((f) => f.rel.endsWith('entities/ereignisse-subtyp.css')).text;
  const body = css.match(/\n\.gz-subtyp-badge\s*\{([^{}]*)\}/)[1];
  const get = (p) => body.match(new RegExp(`(?:^|[;\\s])${p}\\s*:\\s*([^;]+)`))[1];
  const fails = [];
  for (const [theme, map] of Object.entries(THEMES)) for (const n of Object.keys(LIGHT).filter((k) => /^--card-accent-event-/.test(k))) {
    const c = ratio(get('color'), get('background'), map, { '--gz-subtyp-color': `var(${n})` });
    if (!(c >= 4.5)) fails.push(`${theme} ${n} ${c?.toFixed(2)}`);
  }
  assert.deepEqual(fails, []);
});

// Ohne --palette-dark: die Unterwelt-Plakette nimmt das Paar --color-badge-inverse-*.
test('Palette-Plakette: jeder Farbton >= 4.5:1 auf seiner Toenung', () => {
  const tint = (n) => [`color-mix(in srgb, var(${n}) var(--figpal-text-mix), var(--color-text))`,
    `color-mix(in srgb, var(${n}) var(--figpal-bg-mix), var(--color-surface))`];
  const fails = [];
  for (const [theme, map] of Object.entries(THEMES)) for (const n of Object.keys(LIGHT).filter((k) => /^--palette-(?!unterwelt|dark$)/.test(k))) {
    const c = ratio(...tint(n), map);
    if (!(c >= 4.5)) fails.push(`${theme} ${n} ${c?.toFixed(2)}`);
  }
  assert.deepEqual(fails, []);
});
