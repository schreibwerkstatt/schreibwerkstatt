// Tripwire fuer prosa-Hartregeln aus CLAUDE.md, die sonst nur als Text
// existieren und unter Kontextdruck driften:
//   1. Styles nur in public/css/ — kein statisches `style="`-Attribut in Partials
//      (dynamisches `:style="` ist erlaubt, z.B. das verpflichtende Progress-Bar-
//      Pattern `:style="{ '--progress': ... }"`).
//   2. Combobox statt <select> — kein natives <select> in Partials, ausser den
//      explizit erlaubten Admin-/technischen Settings (admin-*.html).
// Prosa-Regel = Vorschlag, Test = Gesetz. Neuer Verstoss → CI rot.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PARTIALS_DIR, REPO_ROOT, stripHtmlComments, stripJsLineComment, walk } from './_helpers/scan.mjs';

// Generierter Snapshot + Legacy-Migrations-Chain + die NOW_ISO_SQL-Definition
// selbst sind von der datetime('now')-Regel ausgenommen (dort ist der Wert
// dokumentiert bzw. spiegelt absichtlich Alt-Defaults).
const DATETIME_SKIP = new Set([
  join(REPO_ROOT, 'db', 'squashed-schema.js'),
  join(REPO_ROOT, 'db', 'migrations.js'),
  join(REPO_ROOT, 'db', 'now.js'),
]);
const DATETIME_SCAN_DIRS = [
  join(REPO_ROOT, 'db'),
  join(REPO_ROOT, 'routes'),
  join(REPO_ROOT, 'lib'),
];

function partialFiles() {
  return readdirSync(PARTIALS_DIR)
    .filter((f) => f.endsWith('.html'))
    .map((f) => join(PARTIALS_DIR, f));
}

test('no static style="" attribute in partials (dynamisches :style erlaubt)', () => {
  // `\sstyle=` matcht ` style="` aber nicht ` :style="` (Zeichen vor "style"
  // ist dort ":") und nicht `x-bind:style`/`data-style`.
  const STATIC_STYLE_RE = /\sstyle\s*=\s*["']/;
  const violations = [];
  for (const file of partialFiles()) {
    const rel = relative(REPO_ROOT, file);
    const lines = stripHtmlComments(readFileSync(file, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (STATIC_STYLE_RE.test(lines[i])) violations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.equal(
    violations.length,
    0,
    'Statisches inline style="" gefunden — Styles gehoeren nach public/css/:\n  ' +
      violations.join('\n  '),
  );
});

test('no native <select> in partials (Combobox-Pflicht, ausser admin-*.html)', () => {
  const SELECT_RE = /<select\b/;
  const violations = [];
  for (const file of partialFiles()) {
    const rel = relative(REPO_ROOT, file);
    // Admin-/technische Settings sind die dokumentierte Ausnahme (Modell-IDs,
    // Flavours, native Picker).
    if (/\/admin-[^/]+\.html$/.test(rel.replace(/\\/g, '/'))) continue;
    const lines = stripHtmlComments(readFileSync(file, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (SELECT_RE.test(lines[i])) violations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.equal(
    violations.length,
    0,
    'Natives <select> gefunden — Alpine.data("combobox") verwenden:\n  ' + violations.join('\n  '),
  );
});

test('no <details>/<summary> in partials (collapsible-toggle-Pflicht)', () => {
  const DETAILS_RE = /<\/?(details|summary)\b/i;
  const violations = [];
  for (const file of partialFiles()) {
    const rel = relative(REPO_ROOT, file);
    const lines = stripHtmlComments(readFileSync(file, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (DETAILS_RE.test(lines[i])) violations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.equal(
    violations.length,
    0,
    'Natives <details>/<summary> gefunden — .collapsible-toggle + .history-chevron verwenden:\n  ' +
      violations.join('\n  '),
  );
});

test('no <style> block in partials (Styles nur in public/css/)', () => {
  const violations = [];
  for (const file of partialFiles()) {
    const rel = relative(REPO_ROOT, file);
    const lines = stripHtmlComments(readFileSync(file, 'utf8')).split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (/<style\b/i.test(lines[i])) violations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.equal(
    violations.length,
    0,
    '<style>-Block gefunden — Styles gehoeren nach public/css/:\n  ' + violations.join('\n  '),
  );
});

test("no datetime('now') in code-paths (NOW_ISO_SQL-Pflicht, WHERE-Vergleich erlaubt)", () => {
  // Ban auf INSERT/UPDATE/DDL-Defaults. Reine Vergleichs-WHERE-Clauses duerfen
  // datetime('now') behalten — erkennbar an einem zweiten datetime(<spalte>)-Call
  // auf derselben Zeile (z.B. `WHERE datetime(expires_at) < datetime('now')`).
  const NOW_RE = /datetime\(\s*'now'\s*\)/;
  const COMPARISON_RE = /datetime\(\s*(?!'now'\s*\))[^)]+\)/; // datetime(...) mit non-'now'-Arg
  const violations = [];
  for (const dir of DATETIME_SCAN_DIRS) {
    for (const file of walk(dir, '.js')) {
      if (DATETIME_SKIP.has(file)) continue;
      const rel = relative(REPO_ROOT, file);
      const lines = readFileSync(file, 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = stripJsLineComment(lines[i]);
        if (NOW_RE.test(line) && !COMPARISON_RE.test(line)) {
          violations.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
        }
      }
    }
  }
  assert.equal(
    violations.length,
    0,
    "datetime('now') in Code-Pfad gefunden — ${NOW_ISO_SQL} aus db/now.js verwenden:\n  " +
      violations.join('\n  '),
  );
});
