'use strict';
// Teil von post-edit-checks.js: warnt sofort, wenn eine gerade
// bearbeitete Datei den Kategorie-LOC-Cap aus CLAUDE.md („File-Limits /
// Modularitaet") reisst — bevor loc-limits.test.mjs in CI rot wird.
//   • public/js/**.js       → Cap 600
//   • public/partials/*.html → Cap 250
//   • public/css/**.css      → Cap 600
//   • lib|routes|db/**.js, server.js, public/sw.js → Cap 600
// Grandfathering: die gepinnten Ceilings der Altlasten werden LIVE aus
// tests/unit/loc-limits.test.mjs geparst (einzige Quelle, kein Drift). Eine
// allowlisted Datei warnt nur, wenn sie ueber ihr Ceiling waechst (Ratsche).
// Reiner Warner (kein Block), still bei Nicht-Assets / innerhalb der Limits.

const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

// LOC == physische Zeilen, deckungsgleich mit `wc -l` (Schluss-Newline abziehen).
// Muss mit loc() in loc-limits.test.mjs uebereinstimmen.
function loc(src) {
  if (src === '') return 0;
  const n = src.split('\n').length;
  return src.endsWith('\n') ? n - 1 : n;
}

// Gepinnte Altlast-Ceilings aus dem Test ziehen — Set-Gleichheit mit der Ratsche.
function loadCeilings(ROOT) {
  const map = new Map();
  try {
    const test = fs.readFileSync(path.join(ROOT, 'tests', 'unit', 'loc-limits.test.mjs'), 'utf8');
    const re = /'([\w-]+\/[^']+)':\s*(\d+)/g;
    let m;
    while ((m = re.exec(test))) map.set(m[1], Number(m[2]));
  } catch { /* Test fehlt → nur Caps pruefen */ }
  return map;
}

function category(rel) {
  if (/^public\/js\/.+\.js$/.test(rel)) return { label: 'JS-Modul', cap: 600 };
  if (/^public\/partials\/[^/]+\.html$/.test(rel)) return { label: 'HTML-Partial', cap: 250 };
  if (/^public\/css\/.+\.css$/.test(rel)) return { label: 'CSS-File', cap: 600 };
  if (rel === 'db/migrations.js') return null; // append-only, siehe `exclude` im Test
  if (/^(?:lib|routes|db)\/.+\.js$/.test(rel) || rel === 'server.js' || rel === 'public/sw.js') {
    return { label: 'Server-/Einstiegs-Modul', cap: 600 };
  }
  return null;
}

/** Warnung als Text oder null. `rel` ist repo-relativ. */
function checkFile(rel, ROOT = REPO_ROOT) {
  const cat = category(rel);
  if (!cat || /(^|\/)vendor\//.test(rel)) return null;

  let n;
  try {
    n = loc(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch {
    return null; // Datei (noch) nicht lesbar → still
  }

  const ceilings = loadCeilings(ROOT);
  const msgs = [];

  if (ceilings.has(rel)) {
    const ceiling = ceilings.get(rel);
    if (n > ceiling) {
      msgs.push(
        `${rel}: ${n} LOC > gepinntes Ceiling ${ceiling} (${cat.label}-Altlast) — darf nur schrumpfen.`,
        '  Datei splitten (Allowlist-Eintrag in loc-limits.test.mjs dann streichen) oder kuerzen — sonst loc-limits.test rot.',
      );
    }
  } else if (n > cat.cap) {
    msgs.push(
      `${rel}: ${n} LOC > ${cat.cap}-Cap (${cat.label}) — in <name>/-Subfolder splitten`,
      '  (Facade-File re-exportiert Sub-Module; siehe CLAUDE.md „File-Limits / Modularitaet") — sonst loc-limits.test rot.',
    );
  }

  return msgs.length ? '[loc-limit] ' + msgs.join('\n') : null;
}

module.exports = { checkFile };
