// Tripwire-Test: Storage-Zugriff im Frontend ausschliesslich ueber
// public/js/repo/content.js (contentRepo). Direkte `/api/`-Fetches in
// `public/js/**` sind ein Architektur-Verstoss gegen die Repo-Indirektion und
// scheitern hier sofort. Das Verbot der `bs*`-Wrapper (auch im Frontend) steht
// in content-store-tripwire.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JS_DIR, rel, stripJsLineComment, walk } from './_helpers/scan.mjs';

// Dateien, in denen `/api/`-Aufrufe legitim sind: nach Schritt 3 + 3b + 3c
// keine mehr. Die Allowlist ist leer. Jede neue Verletzung scheitert hier.
const ALLOW_API = new Set([]);

const API_RE = /['"`]\/api\//;

test('no /api/ fetch outside the explicit allow-list', () => {
  const violations = [];
  for (const file of walk(JS_DIR, '.js')) {
    const r = rel(file);
    if (ALLOW_API.has(r)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      // Kommentare entfernen, damit Erwaehnungen in Doku nicht failen.
      if (API_RE.test(stripJsLineComment(lines[i]))) violations.push(`${r}:${i + 1}: ${lines[i].trim()}`);
    }
  }
  assert.equal(violations.length, 0,
    'Direkter /api/-Zugriff ausserhalb der Allowlist:\n  ' + violations.join('\n  '));
});
