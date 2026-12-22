// Quellen-Cache (public/js/sources/source-cache.js): Beleg-Picker und Quellen-
// Popover halten die Quellenliste eines Buchs modulweit. Jeder Schreibweg auf
// die Quellen eines Buchs muss ihn verwerfen — sonst fehlt eine neue Quelle bis
// zum Buchwechsel. Gesendet wird ausschliesslich ueber `notifySourcesChanged`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const WRITERS = [
  'public/js/sources/manage.js',                  // anlegen, aendern, zuordnen, loeschen
  'public/js/sources/import-panel.js',            // BibTeX/RIS-Import
  'public/js/sources/from-research.js',           // Recherche-Board → Quelle
  'public/js/chat/research-chat-proposals.js',    // Recherche-Chat → Quelle
  'public/js/editor/lektorat-evidence.js',        // Lektorat-Beleg ordnet zu
  'public/js/book/book-settings/citation.js',     // Zitierstil (Label im Picker)
  'public/js/app/app-collab-stream.js',           // Live-Abgleich, Bereich `quellen`
];

test('jeder Schreibweg verwirft den Quellen-Cache', () => {
  for (const f of WRITERS) assert.match(read(f), /notifySourcesChanged\(/, f);
});

test('kein handgebautes SOURCES_CHANGED-Event neben dem Helper', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      if (!p.endsWith('.js')) continue;
      const rel = relative(ROOT, p);
      if (rel === 'public/js/sources/source-cache.js') continue;
      if (/new CustomEvent\(\s*EVT\.SOURCES_CHANGED/.test(readFileSync(p, 'utf8'))) offenders.push(rel);
    }
  };
  walk(join(ROOT, 'public/js'));
  assert.deepEqual(offenders, []);
});
