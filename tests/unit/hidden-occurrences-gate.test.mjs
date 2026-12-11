// Gate: vom Lernmodell ausgeblendete Beat-/Motiv-Fundstellen (`hidden = 1`)
// zählen nie als Beleg. Jede Leseabfrage auf plot_beat_occurrences bzw.
// motif_occurrences muss die Spalte darum bewusst behandeln — filtern
// (`o.hidden = 0`) oder selektieren und im Code trennen. Ausgenommen sind nur
// Abfragen, für die eine ausgeblendete Zeile dasselbe aussagt wie eine sichtbare
// (Zeitpunkt des letzten Laufs, «lief der Scan überhaupt»).
// Doku: docs/semantic-learning.md#ausgeblendete-fundstellen
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DIRS = ['db', 'routes', 'lib'];
const SKIP = [/^db\/migrations\//, /^db\/migrations\.js$/, /^db\/squashed-schema\.js$/];
const TABLE_RE = /FROM\s+(motif_occurrences|plot_beat_occurrences)\b/g;

// Abfragen, die ausgeblendete Zeilen absichtlich mitzählen.
const EXEMPT = [
  { file: 'db/plot/anchor.js', re: /MAX\(o\.created_at\)/, why: 'Zeitpunkt des letzten Anker-Laufs' },
  { file: 'db/plot/anchor.js', re: /EXISTS \(SELECT 1 FROM plot_beat_occurrences o WHERE o\.beat_id = b\.id\)/, why: 'Beat war schon verankert (Stale-Heuristik)' },
  { file: 'db/motifs/occurrences.js', re: /SELECT 1\s+FROM motif_occurrences o[\s\S]*LIMIT 1/, why: 'hasOccurrences: lief der Scan' },
];

function* jsFiles(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* jsFiles(full);
    else if (ent.name.endsWith('.js')) yield full;
  }
}

// Die SQL-Zeichenkette um den Treffer: vom öffnenden bis zum schliessenden
// Backtick bzw. Hochkomma.
function statementAround(src, ix) {
  const open = Math.max(src.lastIndexOf('`', ix), src.lastIndexOf("'", ix));
  const quote = src[open];
  const close = src.indexOf(quote, ix);
  return src.slice(open + 1, close < 0 ? undefined : close);
}

test('jede Leseabfrage auf Fundstellen behandelt ausgeblendete Zeilen', () => {
  const offenders = [];
  let seen = 0;
  for (const dir of DIRS) {
    for (const full of jsFiles(path.join(ROOT, dir))) {
      const rel = path.relative(ROOT, full).split(path.sep).join('/');
      if (SKIP.some(re => re.test(rel))) continue;
      const src = fs.readFileSync(full, 'utf8');
      for (const m of src.matchAll(TABLE_RE)) {
        const stmt = statementAround(src, m.index);
        if (/^\s*DELETE\b/i.test(stmt)) continue;
        seen++;
        if (/\bhidden\b/.test(stmt)) continue;
        if (EXEMPT.some(e => e.file === rel && e.re.test(stmt))) continue;
        const line = src.slice(0, m.index).split('\n').length;
        offenders.push(`${rel}:${line}`);
      }
    }
  }
  assert.ok(seen >= 8, `Gate findet die Abfragen nicht mehr (${seen})`);
  assert.deepEqual(offenders, [], 'Abfrage ohne hidden-Behandlung — `o.hidden = 0` ergänzen oder begründet in EXEMPT');
});
