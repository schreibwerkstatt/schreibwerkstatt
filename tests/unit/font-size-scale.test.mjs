// Ratsche fuer die Schriftgroessen-Skala (tokens/typography.css): `font-size`
// kommt aus `--font-size-*` (bzw. `--font-em-*` / `em` fuer schrift-relative
// Groessen), nicht als roher px-/rem-Wert.
//
// WARUM: dieselbe Drift wie bei den Abstaenden (spacing-scale.test.mjs) — ein
// roher Wert liegt auf keiner Stufe der Skala und taucht darum in keiner
// Nachbarkarte wieder auf. Die geteilte Owner-Karte „Geteilte Links" trug 16
// rohe Groessen, waehrend die Skala dieselben Werte als Token anbot.
//
// Modell wie loc-limits / spacing-scale: harte Regel + Allowlist der
// bestehenden Ueberschreiter als Ratschen-Ceiling (nur runter).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO_ROOT = new URL('../../', import.meta.url).pathname;
const CSS_DIR = join(REPO_ROOT, 'public', 'css');
const rel = (p) => relative(join(REPO_ROOT, 'public'), p).split('\\').join('/');

// Ausgenommen — mit Begruendung:
//   tokens/          definiert die Skala.
//   share/*          eigenes Token-Set ohne Typo-Tokens (pre-auth Reader).
//   landing.css      eigenstaendige Marketing-Seite ausserhalb der App-Shell.
const EXCLUDED = ['css/tokens/', 'css/share/', 'css/share.css', 'css/landing.css', 'css/landing-sections.css'];

// Bestehende Ueberschreiter: Zahl = aktueller Stand (Ratsche, nur runter).
const ALLOW = {
  'css/book-overview/domain.css': 1,          // Hero-Zahl 20px zwischen lg und xl
  'css/components/comment-rail.css': 7,       // share-erreichbar (DESIGN.md Regel 2): Share-Reader kennt keine Typo-Tokens
  'css/components/icons.css': 1,              // share-erreichbar, s. o.
  'css/entities/figur-werkstatt.css': 1,
  'css/page/page-revision-viewer.css': 2,
  'css/page/page-view.css': 1,                // 700px ist der Divisor der Container-Zoom-Formel, keine Groesse
};

const PROP_RE = /(?<![\w-])font-size\s*:\s*([^;{}]+);/g;
const VAL_RE = /(?<![\w.\-])-?(\d*\.?\d+)(rem|px)(?![\w-])/g;
// Fallback in `var(--token, 12px)` zaehlt nicht — der Wert gilt nur dort, wo
// das Token fehlt (Share-Reader-Module).
const stripVarFallbacks = (v) => {
  let prev;
  do { prev = v; v = v.replace(/var\(--[\w-]+(?:\s*,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g, 'TOKEN'); } while (v !== prev);
  return v;
};

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'vendor') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
}

export function rawFontSizes(src) {
  const css = src.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of css.matchAll(PROP_RE)) {
    for (const v of stripVarFallbacks(m[1]).matchAll(VAL_RE)) {
      hits.push(`Zeile ${css.slice(0, m.index).split('\n').length}: font-size: … ${v[0]}`);
    }
  }
  return hits;
}

test('Schriftgroessen kommen aus der Token-Skala (Ratsche fuer rohe px-/rem-Werte)', () => {
  const violations = [];
  const seen = new Set();
  for (const file of walk(CSS_DIR)) {
    const r = rel(file);
    if (EXCLUDED.some((e) => r.startsWith(e))) continue;
    const hits = rawFontSizes(readFileSync(file, 'utf8'));
    const ceiling = ALLOW[r];
    if (ceiling === undefined) {
      if (hits.length) {
        violations.push(`${r}: ${hits.length} rohe Schriftgroesse — Token aus tokens/typography.css ` +
          `nehmen (--font-size-* / --font-em-*):\n      ${hits.join('\n      ')}`);
      }
      continue;
    }
    seen.add(r);
    if (hits.length > ceiling) {
      violations.push(`${r}: ${hits.length} rohe Schriftgroessen > Ceiling ${ceiling} — Altlast darf nur schrumpfen:\n      ${hits.join('\n      ')}`);
    } else if (hits.length < ceiling) {
      violations.push(`${r}: nur noch ${hits.length} statt ${ceiling} — Ceiling nachziehen (oder Eintrag streichen, wenn 0).`);
    }
  }
  for (const r of Object.keys(ALLOW)) {
    if (seen.has(r)) continue;
    violations.push(existsSync(join(REPO_ROOT, 'public', r))
      ? `${r}: keine rohen Schriftgroessen mehr — Allowlist-Eintrag entfernen.`
      : `${r}: Allowlist-Eintrag verweist auf geloeschte Datei — Eintrag entfernen.`);
  }
  assert.equal(violations.length, 0, `Schriftgroessen-Skala verletzt:\n  ${violations.join('\n  ')}`);
});

// Erste font-size der Regel, die am Zeilenanfang mit genau diesem Selektor steht.
function groessenAus(dateien) {
  const css = dateien.map((f) => readFileSync(join(CSS_DIR, f), 'utf8')).join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  return (sel) => css.match(new RegExp(`^\\${sel} \\{[^}]*?font-size:\\s*([^;]+);`, 'm'))?.[1];
}

// Beschriftungen waehlbarer Optionen stehen im selben Formular untereinander
// (Schalter unter Radio-Kacheln unter Checkboxen) und tragen darum dieselbe
// Stufe wie das Zeilen-Label. Die groessere Stufe gehoert den Werten (Input,
// Combobox).
test('Schalter-, Radio-, Checkbox- und Zeilen-Beschriftung haben dieselbe Schriftgroesse', () => {
  const groesse = groessenAus(['components/toggle-switch.css', 'components/card-form/form-elements.css', 'book/titelwerkstatt.css']);
  const soll = 'var(--font-size-sm)';
  assert.deepEqual(
    Object.fromEntries(['.card-form-label', '.form-radio-option', '.form-check-title', '.toggle-switch__label', '.tw-field-label'].map((s) => [s, groesse(s)])),
    { '.card-form-label': soll, '.form-radio-option': soll, '.form-check-title': soll, '.toggle-switch__label': soll, '.tw-field-label': soll },
  );
});

// Werte tragen die groessere Stufe, ein- wie mehrzeilig: Textarea, Combobox und
// Input stehen im selben Formular untereinander.
test('Formularfelder (Textarea, Combobox, Input) haben dieselbe Schriftgroesse', () => {
  const groesse = groessenAus(['components/card-form/form-elements.css', 'components/combobox.css',
    'components/share-links.css', 'entities/recherche/board.css']);
  const felder = ['.card-form-input', '.card-form-textarea', '.combobox-trigger', '.share-create__textarea', '.recherche-input'];
  assert.deepEqual(
    Object.fromEntries(felder.map((s) => [s, groesse(s)])),
    Object.fromEntries(felder.map((s) => [s, 'var(--font-size-base)'])),
  );
});

// `em` gehoert in den Fliesstext (Ueberschrift, Inline-Code, Zitatmarker folgen
// dem Lesezoom). In der Bedienoberflaeche rechnet es Zwischengroessen aus, die
// auf keiner Stufe liegen, und verschachtelt faellt es unter die 12px-Untergrenze.
test('em-Schriftgroessen nur in Fliesstext-Dateien', () => {
  const FLIESSTEXT = {
    'css/chat.css': 'gerendertes Markdown der Antworten',
    'css/components/manuscript-content.css': 'Manuskript',
    'css/components/manuscript-stream.css': 'Manuskript',
    'css/editor/book/book-editor-structure.css': 'Manuskript',
    'css/editor/focus/focus-content.css': 'Manuskript',
    'css/editor/shared/editor-chrome.css': 'nur das Ausrufezeichen im Kreis des Entwurf-Banners',
    'css/entities/recherche/chat.css': 'hochgestellter Zitatmarker',
    'css/page/page-view.css': '@Erwaehnungen im Manuskript',
  };
  const treffer = [];
  const benutzt = new Set();
  for (const file of walk(CSS_DIR)) {
    const r = rel(file);
    if (EXCLUDED.some((e) => r.startsWith(e))) continue;
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(PROP_RE)) {
      if (!/--font-em-|(?<![\w.-])\d*\.?\d+em(?![\w-])/.test(m[1])) continue;
      if (FLIESSTEXT[r]) benutzt.add(r); else treffer.push(`${r}: font-size: ${m[1].trim()}`);
    }
  }
  assert.deepEqual(treffer, [], 'Stufe aus --font-size-* nehmen');
  assert.deepEqual(Object.keys(FLIESSTEXT).filter((r) => !benutzt.has(r)), [], 'Eintrag ohne Treffer streichen');
});
