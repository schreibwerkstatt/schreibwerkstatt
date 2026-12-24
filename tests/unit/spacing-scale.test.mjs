// Ratsche fuer die Abstands-Skala aus CLAUDE.md ("Styles nur in public/css",
// DESIGN.md "Token-Pflicht" + "Karten-Innenraum"): Margins, Paddings und Gaps
// kommen aus `--space-*` / `--pad-*` / `--card-gap-*`, nicht als roher rem-/px-
// Wert.
//
// WARUM eine eigene Regel neben der Token-Prosa: Tokens allein garantieren
// keine gleiche Organisation — sie garantieren nur, dass ein willkuerlicher
// Abstand aus einer Liste von 16 gewaehlt wird. Aber ein roher Wert ist die
// Vorstufe davon: neben der 16-stufigen Skala standen einmal 25 verschiedene
// rem- und 24 verschiedene px-Werte, `0.7rem` (11,2 px) und `0.9rem` (14,4 px)
// darunter — Werte, die auf keiner Rasterstufe liegen und darum in KEINER
// Nachbarkarte wieder auftauchen koennen. Wer sie duldet, hat de facto keine
// Skala mehr.
//
// Modell wie loc-limits.test.mjs: harte Regel + Allowlist der bestehenden
// Ueberschreiter als Ratschen-Ceiling. Neue Datei mit rohem Wert -> CI rot;
// allowlisted Datei waechst -> CI rot; Datei ist sauber geworden -> CI rot mit
// der Aufforderung, den Eintrag zu streichen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const CSS_DIR = join(REPO_ROOT, 'public', 'css');
const rel = (p) => relative(join(REPO_ROOT, 'public'), p).split('\\').join('/');

// Ausgenommene Pfade — mit Begruendung, nicht als Sammelbecken:
//   share/*            eigenes Token-Set (--share-*), bewusste Kopie fuer den
//                      pre-auth Reader-Modulgraph (siehe docs/share-link.md).
//   Lesesatz-Dateien   Manuskript-Typografie rechnet in em/rem relativ zum
//                      Leserhythmus, nicht im 4-px-UI-Raster.
//   landing.css        eigenstaendige Marketing-Seite ausserhalb der App-Shell.
const EXCLUDED = [
  'css/share/',
  'css/share.css',
  'css/components/manuscript-content.css',
  'css/components/manuscript-stream.css',
  'css/editor/focus/',
  'css/page/page-revision-viewer.css',
  'css/page/page-view.css',
  'css/landing.css',
  'css/landing-sections.css',
];

// Bestehende Ueberschreiter: Zahl = aktueller Stand (Ratsche, nur runter).
// Es sind durchweg GEOMETRIE-Werte (Control-Hoehen, Icon-Freiraum, Dock-Breiten),
// die auf keiner Abstands-Stufe liegen sollen — kein Abstand zwischen Elementen.
// Trotzdem gepinnt statt pauschal erlaubt: sonst waere jeder neue rohe Wert in
// diesen Dateien unsichtbar.
const ALLOW = {
  'css/analysis/zeitleiste.css': 1,
  'css/chat.css': 1,
  'css/components/card-form/card-blocks.css': 1,
  'css/components/card-form/form-elements.css': 1,
  'css/components/icon-btn.css': 1,
  'css/editor/book/book-editor.css': 2,
  'css/editor/notebook/page-head.css': 2,
  'css/entities/figuren.css': 1,
  'css/entities/ideen.css': 1,
  'css/layout/base.css': 3,
  'css/page/page-content-skeleton.css': 1,
  'css/page/stt-dock.css': 1,
  'css/page/tts-dock.css': 1,
  'css/search.css': 2,
};

// `em` bewusst NICHT geprueft: es ist schriftgroessen-relativ und gehoert damit
// zur typografischen, nicht zur Raster-Skala (`padding: 0.25em` skaliert mit
// dem Badge-Text mit, `padding: 4px` nicht). Das ist eine andere Entscheidung,
// kein Schlupfloch — wer ein `em` setzt, sagt „relativ zur Schrift".
const PROP_RE =
  /(?<![\w-])((?:row-|column-)?gap|margin|padding)(-(?:top|bottom|left|right|inline|block)(?:-(?:start|end))?)?(\s*:\s*)([^;{}]+);/g;
const VAL_RE = /(?<![\w.\-])-?(\d*\.?\d+)(rem|px)(?![\w-])/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'vendor') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

function rawSpacingValues(file) {
  // Kommentare zu Whitespace: ein auskommentiertes Beispiel zaehlt nicht.
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of src.matchAll(PROP_RE)) {
    for (const v of m[4].matchAll(VAL_RE)) {
      const line = src.slice(0, m.index).split('\n').length;
      hits.push(`Zeile ${line}: ${m[1]}${m[2] || ''}: … ${v[0]}`);
    }
  }
  return hits;
}

test('Abstaende kommen aus der Token-Skala (Ratsche fuer rohe rem-/px-Werte)', () => {
  const violations = [];
  const seen = new Set();

  for (const file of walk(CSS_DIR)) {
    const r = rel(file);
    if (EXCLUDED.some((e) => r.startsWith(e))) continue;
    const hits = rawSpacingValues(file);
    const ceiling = ALLOW[r];

    if (ceiling === undefined) {
      if (hits.length) {
        violations.push(
          `${r}: ${hits.length} roher Abstandswert — Token aus tokens/spacing.css nehmen ` +
            `(--space-* / --card-gap-*):\n      ` + hits.join('\n      '),
        );
      }
      continue;
    }

    seen.add(r);
    if (hits.length > ceiling) {
      violations.push(
        `${r}: ${hits.length} rohe Abstandswerte > gepinntes Ceiling ${ceiling} — ` +
          `Altlast darf nur schrumpfen:\n      ` + hits.join('\n      '),
      );
    } else if (hits.length < ceiling) {
      violations.push(
        `${r}: nur noch ${hits.length} statt ${ceiling} — Ceiling im Test nachziehen ` +
          `(oder Eintrag streichen, wenn 0), damit die Ratsche nicht zurueckfaellt.`,
      );
    }
  }

  for (const r of Object.keys(ALLOW)) {
    if (seen.has(r)) continue;
    const full = join(REPO_ROOT, 'public', r);
    violations.push(
      existsSync(full)
        ? `${r}: keine rohen Abstandswerte mehr — Allowlist-Eintrag entfernen.`
        : `${r}: Allowlist-Eintrag verweist auf geloeschte Datei — Eintrag entfernen.`,
    );
  }

  assert.equal(violations.length, 0, `Abstands-Skala verletzt:\n  ${violations.join('\n  ')}`);
});

// Semantische Abstands-Tokens (Zellgroessen, Karten-Rhythmus, Control-Padding)
// werden aus der Skala ZUSAMMENGESETZT, nicht mit eigenem Rohwert belegt —
// sonst liegt die Token-Schicht selbst neben dem Raster (frueher: `7px 10px`),
// und wer `--space-sm` verschiebt, verschiebt die Controls nicht mit.
// Primitive (`--space-*`) und Geometrie (Spaltenbreiten, Fokus-Offset, Radius,
// Border) sind keine Abstaende zwischen Elementen und tragen weiter Rohwerte.
const SEMANTIC_SPACING_RE = /^--(?:pad-[\w-]+|card-gap-[\w-]+|layout-gap|sticky-[\w-]+|size-[\w-]*(?:padding|inset)[\w-]*)$/;

test('Semantische Abstands-Tokens bestehen nur aus --space-* (kein Rohwert in tokens/)', () => {
  const violations = [];
  for (const file of walk(join(CSS_DIR, 'tokens'))) {
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of src.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
      if (!SEMANTIC_SPACING_RE.test(m[1])) continue;
      // Fallback einer Laufzeit-Variable (`var(--job-queue-h, 0px)`) ist kein Abstand.
      const value = m[2].replace(/var\(--[\w-]+,\s*0(?:px)?\)/g, '');
      const raw = [...value.matchAll(VAL_RE)].map((v) => v[0]);
      if (raw.length) {
        const line = src.slice(0, m.index).split('\n').length;
        violations.push(`${rel(file)}:${line}: ${m[1]}: ${m[2].trim()} — roh: ${raw.join(', ')}`);
      }
    }
  }
  assert.equal(violations.length, 0, `Semantischer Token mit Rohwert (aus --space-* zusammensetzen):\n  ${violations.join('\n  ')}`);
});

// Die Stufenliste ist eine Entscheidung, kein Nachtrag: rund ein Viertel aller
// Verwendungen liegt schon auf Zwischenstufen neben dem 4-px-Raster. Eine neue
// Stufe (oder ein Alias wie `--space-2` neben `--space-2xs` — zwei Namen fuer
// dieselbe Erscheinung) laeuft ueber diese Liste und DESIGN.md "Token-Pflicht".
const SCALE = {
  '--space-1': '1px', '--space-2xs': '2px', '--space-3': '3px', '--space-xs': '4px',
  '--space-5': '5px', '--space-6': '6px', '--space-sm': '8px', '--space-10': '10px',
  '--space-md': '12px', '--space-14': '14px', '--space-lg': '16px', '--space-18': '18px',
  '--space-20': '20px', '--space-xl': '24px', '--space-2xl': '32px',
};

test('Abstands-Skala ist eingefroren (genau diese --space-*-Stufen)', () => {
  const src = readFileSync(join(CSS_DIR, 'tokens', 'spacing.css'), 'utf8');
  const found = Object.fromEntries([...src.matchAll(/(--space-[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  assert.deepEqual(found, SCALE, 'Skala geaendert — bewusste Entscheidung? Dann SCALE hier und DESIGN.md "Token-Pflicht" nachziehen.');
  for (const file of walk(CSS_DIR)) {
    if (file.endsWith(join('tokens', 'spacing.css'))) continue;
    const s = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const m = s.match(/(?<![\w-])(--space-[\w-]+)\s*:/);
    assert.equal(m, null, `${rel(file)} definiert ${m?.[1]} — --space-* nur in tokens/spacing.css`);
  }
});

// Karten-Innenraum (DESIGN.md "Karten-Innenraum", public/css/CLAUDE.md): das
// Vokabular in card-blocks.css kennt GENAU zwei vertikale Abstaende —
// `--card-gap-section` und `--card-gap-tight` — plus `0`. Eine dritte Stufe im
// SSoT selbst (frueher: `.filter-bar` 10px, `.muted-msg--spaced` 14px) waere
// die Drift, gegen die das Vokabular steht; Toolbars tragen
// `--card-gap-section` nach unten.
test('card-blocks.css: vertikale Abstaende nur --card-gap-section / --card-gap-tight / 0', () => {
  const file = join(CSS_DIR, 'components', 'card-form', 'card-blocks.css');
  const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const OK = /^(?:0|var\(--card-gap-(?:section|tight)\)|auto)$/;
  // Ausnahme mit Grund: die History-Section ist ein abgesetztes Sekundaer-Panel
  // mit Trennlinie (Luft darueber 20px + 18px Innenabstand, gespiegelt am
  // .card-header-Rand) — eigene Geometrie, kein Abstand zwischen Bloecken.
  const EXEMPT = new Set(['.card-history-section']);
  const violations = [];
  for (const m of src.matchAll(/(?<![\w-])margin(-top|-bottom|-block(?:-start|-end)?)?\s*:\s*([^;{}]+);/g)) {
    const parts = m[2].trim().split(/\s+(?![^(]*\))/);
    // Kurzform: nur die vertikalen Glieder (1. und 3.; bei 1–2 Gliedern das 1.).
    const vertical = !m[1]
      ? [parts[0], parts[2] ?? parts[0]]
      : m[1] === '-block' ? [parts[0], parts[1] ?? parts[0]] : [parts[0]];
    const before = src.slice(0, m.index);
    const selector = before.slice(0, before.lastIndexOf('{')).split(/[{}]/).pop().trim();
    if (EXEMPT.has(selector)) continue;
    const bad = vertical.filter((v) => !OK.test(v));
    if (bad.length) {
      const line = src.slice(0, m.index).split('\n').length;
      violations.push(`Zeile ${line}: margin${m[1] || ''}: ${m[2].trim()}`);
    }
  }
  assert.equal(violations.length, 0, `card-blocks.css mit dritter Rhythmusstufe:\n  ${violations.join('\n  ')}`);
});
