// Gemeinsame Scanner fuer die statischen Quelltext-Gates in tests/unit
// (`*-single-place`, `*-tripwire`, `css-*`, `*-drift` …).
//
//   import { walk, cssSources, cssRules, assertStyledOnlyIn } from './_helpers/scan.mjs';
//
// Why zentral: jedes Gate hatte seinen eigenen Verzeichnis-Walker, Kommentar-
// Stripper und CSS-Regel-Parser — mit zufaelligen Abweichungen (ein Gate sah nur
// zwei Verzeichnisebenen, eines strippte keine CSS-Kommentare, eines trennte
// `:not(.a, .b)` am Komma). Ein Scanner, der hier richtig ist, ist es in jedem
// Gate. Die Gates behalten ihre Regeln und Fehlermeldungen; hier steht nur, WIE
// gelesen wird.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const PUBLIC_DIR = join(REPO_ROOT, 'public');
export const CSS_DIR = join(PUBLIC_DIR, 'css');
export const JS_DIR = join(PUBLIC_DIR, 'js');
export const PARTIALS_DIR = join(PUBLIC_DIR, 'partials');
export const INDEX_HTML = join(PUBLIC_DIR, 'index.html');

/** Repo-relativer Pfad mit `/` (Meldungen, Allowlist-Schluessel). */
export const rel = (p) => relative(REPO_ROOT, p).split(sep).join('/');

/** 1-basierte Zeilennummer des Zeichens `idx` in `src`. */
export const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;

function extMatcher(spec) {
  if (spec == null) return () => true;
  if (spec instanceof RegExp) return (name) => spec.test(name);
  const list = Array.isArray(spec) ? spec : [spec];
  return (name) => list.some((e) => name.endsWith(e));
}

/**
 * Dateien unter `dir`, rekursiv, alphabetisch.
 * `opts`: Endung als String, Endungsliste, RegExp auf den Dateinamen — oder ein
 * Objekt `{ ext | exts, skipDirs, rel }`. `skipDirs` sind Verzeichnisnamen (jede
 * Ebene), `rel: true` liefert repo-relative statt absoluter Pfade.
 */
export function walk(dir, opts = {}) {
  const o = (typeof opts === 'string' || Array.isArray(opts) || opts instanceof RegExp) ? { ext: opts } : opts;
  const match = extMatcher(o.ext ?? o.exts);
  const skip = new Set(o.skipDirs || []);
  const out = [];
  (function rec(d) {
    for (const entry of readdirSync(d).sort()) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) { if (!skip.has(entry)) rec(full); }
      else if (match(entry)) out.push(full);
    }
  })(dir);
  return o.rel ? out.map(rel) : out;
}

/** Alle Partials plus index.html (absolute Pfade). */
export const htmlFiles = () => [...walk(PARTIALS_DIR, '.html'), INDEX_HTML];

/**
 * Inhalt des HTML-Elements, das bei `start` mit `<tag` oeffnet (gleichnamige
 * Tags darin mitgezaehlt). Reicht fuer die Partials: kein `<tag` in Attributwerten.
 */
export function innerOf(src, start, tag) {
  const re = new RegExp(`<(/?)${tag}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g');
  re.lastIndex = start;
  let depth = 0;
  let from = -1;
  for (let m; (m = re.exec(src));) {
    if (m[1]) depth--; else depth++;
    if (from < 0) from = re.lastIndex;
    if (depth === 0) return src.slice(from, m.index);
  }
  return src.slice(from < 0 ? start : from);
}

const VOID = new Set(['area', 'br', 'col', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr']);
/**
 * Elemente eines Partials mit Elternteil: `{ tag, attrs, cls, parent, line }`.
 * Kommentare vorher ausblenden; `@include` wird nicht aufgeloest.
 */
export function htmlElements(src) {
  const out = [];
  const stack = [];
  for (const m of src.matchAll(/<(\/?)([a-z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const [, close, tag, attrs] = m;
    if (close) {
      const at = stack.findLastIndex((e) => e.tag === tag);
      if (at >= 0) stack.length = at;
      continue;
    }
    const el = {
      tag, attrs, parent: stack.at(-1) || null, line: lineOf(src, m.index),
      cls: (attrs.match(/(?:^|\s)class="([^"]*)"/)?.[1] || '').split(/\s+/).filter(Boolean),
    };
    out.push(el);
    if (!VOID.has(tag) && !attrs.endsWith('/')) stack.push(el);
  }
  return out;
}

/** Oeffnen-Knopf einer Verlaufszeile (DESIGN.md «History-Item-List»). */
export const HISTORY_OPEN_BTN_RE = /<button\b(?:[^>"']|"[^"]*"|'[^']*')*\sclass="[^"]*\bhistory-item-open\b/g;

// ── Kommentare ───────────────────────────────────────────────────────────────
// Alle Stripper erhalten Zeilen und Spalten (Kommentar → Leerzeichen), damit
// `lineOf` auf dem gestrippten Text dieselbe Zeile meldet wie im Editor.
const blank = (c) => c.replace(/[^\n]/g, ' ');

export const stripCssComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, blank);

/** `<!-- … -->` ausblenden; `keepIncludes` laesst `<!-- @include x -->` stehen. */
export const stripHtmlComments = (src, { keepIncludes = false } = {}) =>
  src.replace(keepIncludes ? /<!--(?!\s*@include)[\s\S]*?-->/g : /<!--[\s\S]*?-->/g, blank);

/** Block- und Zeilenkommentare; `//` nach `:` (URL) oder in einem Quote-Start bleibt. */
export const stripJsComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, blank)
  .replace(/(^|[^:'"`\\])(\/\/[^\n]*)/g, (m, pre, c) => pre + blank(c));

/**
 * Zeilenweise Variante fuer Zeilen-Scanner: Kommentarzeilen (`//`, `*`, `/*`)
 * werden leer, sonst wird ab dem ersten `//` abgeschnitten.
 */
export function stripJsLineComment(line) {
  const trim = line.trim();
  if (trim.startsWith('//') || trim.startsWith('*') || trim.startsWith('/*')) return '';
  const idx = line.indexOf('//');
  return idx >= 0 ? line.slice(0, idx) : line;
}

// ── CSS ──────────────────────────────────────────────────────────────────────
let cssCache = null;
function allCss() {
  cssCache ??= walk(CSS_DIR, '.css').map((file) => {
    const raw = readFileSync(file, 'utf8');
    return { file, rel: rel(file), raw, text: stripCssComments(raw) };
  });
  return cssCache;
}

const matchesAny = (r, list) => list.some((x) => (x instanceof RegExp ? x.test(r) : r.startsWith(x)));

/**
 * Alle CSS-Dateien unter public/css: `{ file, rel, raw, text }`, `text` ohne
 * Kommentare (zeilentreu). `exclude`: repo-relative Pfad-Praefixe oder RegExps.
 */
export function cssSources({ exclude = [] } = {}) {
  return allCss().filter((s) => !matchesAny(s.rel, exclude));
}

/** Selektorliste an Kommas der obersten Ebene trennen (`:not(.a, .b)` bleibt ganz). */
export function splitTop(list) {
  const out = []; let depth = 0, cur = '';
  for (const ch of list) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** Letztes Glied (das gestylte Element) je Selektor der Liste. */
export const lastCompounds = (selector) => splitTop(selector).map((s) => s.split(/[\s>+~]+/).pop() || '');

/**
 * Innerste `selektor { deklarationen }`-Bloecke eines (kommentarfreien) CSS-Texts:
 * `{ selector, selectors, body, line }` — `line` ist die Zeile des Selektors.
 */
export function cssRules(text) {
  const out = [];
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const at = m.index + m[1].length - m[1].trimStart().length;
    const selector = m[1].trim();
    out.push({ selector, selectors: splitTop(selector), body: m[2], line: lineOf(text, at) });
  }
  return out;
}

/** Deklarationen eines Regelkoerpers: `[{ prop, decl }]` (leere ausgelassen). */
export const declarations = (body) => body.split(';')
  .map((d) => ({ prop: d.includes(':') ? d.split(':')[0].trim() : '', decl: d.trim() }))
  .filter((d) => d.prop);

const toTest = (x) => (typeof x === 'function' ? x : x instanceof RegExp ? (v) => x.test(v) : (v) => v.includes(`.${x}`));

/**
 * Regeln, die auf der Zielklasse Eigenschaften aus `props` setzen — ausserhalb
 * der `owners`. Liefert `datei:zeile  selektor { deklaration }`.
 *   target     Klassenname (Teilstring `.name`), RegExp oder Praedikat
 *   props      RegExp auf den Eigenschaftsnamen oder Praedikat
 *   scope      'last': nur das letzte Glied (das gestylte Element) zaehlt;
 *              'any': der ganze Selektor
 *   skipPseudo Glieder mit Pseudo-Element (`::before`) zaehlen nicht
 */
export function lookViolations({ target, props, owners = [], exclude = [], scope = 'last', skipPseudo = false }) {
  const hit = toTest(target);
  const isProp = typeof props === 'function' ? props : (p) => props.test(p);
  const bad = [];
  for (const src of cssSources({ exclude })) {
    if (owners.includes(src.rel)) continue;
    for (const r of cssRules(src.text)) {
      const parts = scope === 'last' ? lastCompounds(r.selector) : r.selectors;
      if (!parts.some((p) => hit(p) && !(skipPseudo && p.includes('::')))) continue;
      for (const { prop, decl } of declarations(r.body)) {
        if (isProp(prop)) bad.push(`${src.rel}:${r.line}  ${r.selector} { ${decl} }`);
      }
    }
  }
  return bad;
}

/** `lookViolations` als Assertion; `message` fuehrt die Treffer an. */
export function assertLookOnlyIn({ message, ...opts }) {
  const bad = lookViolations(opts);
  assert.deepEqual(bad, [], `${message}\n${bad.join('\n')}`);
}

/**
 * Jede Erwaehnung von `pattern` (RegExp, z. B. `/\.tag-input\b/`) im kommentar-
 * freien CSS ausserhalb der `owners`: `datei:zeile  treffer`. `ignoreNot` blendet
 * `:not(…)` aus — eine Ausnahme per `:not(.x)` stylt `.x` nicht.
 */
export function styledOutside({ pattern, owners = [], exclude = [], ignoreNot = false }) {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
  const bad = [];
  for (const src of cssSources({ exclude })) {
    if (owners.includes(src.rel)) continue;
    const text = ignoreNot ? src.text.replace(/:not\([^)]*\)/g, blank) : src.text;
    for (const m of text.matchAll(re)) bad.push(`${src.rel}:${lineOf(text, m.index)}  ${m[0]}`);
  }
  return bad;
}

/** `styledOutside` als Assertion; `message` fuehrt die Treffer an. */
export function assertStyledOnlyIn({ message, ...opts }) {
  const bad = styledOutside(opts);
  assert.deepEqual(bad, [], `${message}:\n  ${bad.join('\n  ')}`);
}

// ── Allowlists ───────────────────────────────────────────────────────────────
/**
 * Jeder Allowlist-Eintrag muss noch einen Treffer haben. `allow`: Objekt, Map,
 * Set oder Array von Schluesseln; `seen`: Set oder Praedikat `(key) => boolean`.
 */
export function assertNoStale(allow, seen, label = 'Allowlist') {
  const keys = Array.isArray(allow) ? allow
    : (allow instanceof Map || allow instanceof Set) ? [...allow.keys()] : Object.keys(allow);
  const has = typeof seen === 'function' ? seen : (k) => seen.has(k);
  const stale = keys.filter((k) => !has(k));
  assert.deepEqual(stale, [], `${label}: Eintrag ohne Treffer — entfernen:\n  ${stale.join('\n  ')}`);
}
