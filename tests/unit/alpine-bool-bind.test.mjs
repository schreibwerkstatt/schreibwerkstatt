// Gate: boolesche Attribut-Binds (`:disabled`, `:hidden`, …) dürfen nicht
// `undefined` aus einem Punkt-Ausdruck liefern.
//
// Alpine 3 (x-bind) ersetzt ein `undefined`-Ergebnis durch `""`, sobald der
// Ausdruck einen Punkt enthält (`c===void 0 && n.match(/\./) && (c="")`), und
// `""` entfernt ein boolesches Attribut NICHT, sondern setzt es.
// `:disabled="s.adopting"` sperrt den Knopf also, solange das Feld nie gesetzt
// wurde: der Klick tut nichts, eine Fehlermeldung gibt es nicht.
// Abhilfe: das Ergebnis mit `!!` erzwingen (`:disabled="!!s.adopting"`).
//
// Geprüft werden die Formen, die `undefined` durchreichen: ein nackter Pfad
// (`a.b`), ein nackter Pfad als letzter `||`-Operand (`x || a.b`) und ein nackter
// Pfad links von `&&` (`a.b && …`). Negationen, Vergleiche und Funktionsaufrufe
// gelten als boolesch.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const PUBLIC = join(ROOT, 'public');

const BOOL_ATTRS = 'disabled|hidden|readonly|required|open|inert|multiple|autofocus|novalidate|formnovalidate|reversed|loop|muted|controls|autoplay|playsinline';
const BIND_RE = new RegExp(`(?:^|\\s)(?:x-bind)?:(${BOOL_ATTRS})="([^"]*)"`, 'g');
const PATH = '[\\w$]+(?:\\.[\\w$]+|\\[[^\\]]+\\])+';
const BARE = new RegExp(`^${PATH}$`);
const LAST_OR = new RegExp(`\\|\\|\\s*${PATH}$`);
const FIRST_AND = new RegExp(`^${PATH}\\s*&&`);

// Stabilisierte Module (docs/stabilisiert.md) ändern wir nur mit Befund; hier
// ist das Feld nachweislich immer boolesch.
const EXCEPTIONS = new Map([
  ['public/partials/editor-focus.html|$app.editSaving', 'Focus-Editor stabilisiert; editSaving startet false (app/app-state.js)'],
]);

function htmlFiles(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'vendor') htmlFiles(p, out); }
    else if (p.endsWith('.html')) out.push(p);
  }
  return out;
}

export function riskyExpr(expr) {
  const e = expr.trim();
  if (!e.includes('.')) return false;
  return BARE.test(e) || LAST_OR.test(e) || FIRST_AND.test(e);
}

test('riskyExpr erkennt die undefined-Formen', () => {
  assert.equal(riskyExpr('s.adopting'), true);
  assert.equal(riskyExpr('batchLoading || actionMenuTarget.empty'), true);
  assert.equal(riskyExpr('a.b && !a.c'), true);
  assert.equal(riskyExpr('!!s.adopting'), false);
  assert.equal(riskyExpr('busy || !newName.trim()'), false);
  assert.equal(riskyExpr('sendBtn.disabled()'), false);
  assert.equal(riskyExpr('busy'), false);
});

test('kein boolescher Bind liefert undefined aus einem Punkt-Ausdruck', () => {
  const hits = [];
  for (const file of htmlFiles(PUBLIC)) {
    const rel = relative(ROOT, file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(BIND_RE)) {
      if (!riskyExpr(m[2])) continue;
      if (EXCEPTIONS.has(`${rel}|${m[2].trim()}`)) continue;
      hits.push(`${rel}: :${m[1]}="${m[2]}" → mit !! erzwingen`);
    }
  }
  assert.deepEqual(hits, [], hits.join('\n'));
});
