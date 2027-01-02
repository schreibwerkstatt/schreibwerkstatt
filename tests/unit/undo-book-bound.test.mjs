// Undo-Schritte gehören dem Buch, in dem sie entstanden: wechselt der User das
// Buch, während ein Schreiben läuft, leert der Wechsel die Historie — die späte
// Antwort legte sonst einen Schritt des alten Buchs in die Historie des neuen,
// und Rückgängig änderte dort nichts Sichtbares oder das falsche Buch.
//
// Darum: jede Methode, die nach einem `await` aufzeichnet, fragt davor
// `still()` (cards/book-guard.js#bookStill) bzw. `isSelectedBook(…)`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, rel, walk } from './_helpers/scan.mjs';

const DIRS = ['book/motiv', 'book/recherche', 'book/ideen-board', 'book/plot', 'book-organizer'];
const FILES = ['book/ideen-links.js', 'book/ideen-methods-shared.js'];
const RECORD_RE = /this\.(?:_pushUndo|_record[A-Z]\w*|_afterIdeenRemoved)(?:\?\.)?\(/;
// `m.ok()` = Mutations-Klammer der Plot-Werkstatt (plot/lifecycle.js#_beginMutation).
const GUARD_RE = /still\(\)|isSelectedBook\(|isCurrent\(\)|\bm\.ok\(\)/;
// Schreiben über einen Helfer, der nach einem Buchwechsel `null`/`false` liefert —
// der Aufrufer zeichnet nur bei Erfolg auf.
// Plot (plot/mutation.js): `apply` in `_runMutation({ … })` läuft nur, wenn das Buch noch stimmt.
const GUARDED_APPLY = /return this\._runMutation\(/;
const NULL_ON_SWITCH = /await this\.(?:_patchIdee|_persistOrder|_runMutation|_persistCells)\(/;

/** Methoden eines Objekt-Literals auf Einrückung 2 → { name, body }. */
function methods(src) {
  const out = [];
  let cur = null;
  for (const line of src.split('\n')) {
    const m = /^ {2}(?:async )?([\w$]+)\(.*\) \{$/.exec(line);
    if (m) { cur = { name: m[1], lines: [] }; out.push(cur); continue; }
    if (/^ {2}\},?$/.test(line)) { cur = null; continue; }
    cur?.lines.push(line);
  }
  return out;
}

test('Aufzeichnen nach einem await prüft vorher das Buch', () => {
  const files = [...DIRS.flatMap((d) => walk(join(JS_DIR, d), '.js')), ...FILES.map((f) => join(JS_DIR, f))];
  const bad = [];
  let seen = 0;
  for (const file of files) {
    for (const { name, lines } of methods(readFileSync(file, 'utf8'))) {
      const at = lines.findIndex((l) => RECORD_RE.test(l));
      if (at < 0) continue;
      const before = lines.slice(0, at).join('\n');
      if (!/\bawait\b/.test(before)) continue;
      seen++;
      const last = before.slice(before.lastIndexOf('await ')) + '\n' + lines[at];
      if (/if \(ok\b/.test(lines[at]) && NULL_ON_SWITCH.test(before)) continue;
      if (NULL_ON_SWITCH.test(last) || GUARD_RE.test(last) || GUARDED_APPLY.test(last)) continue;
      bad.push(`${rel(file)}#${name}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(seen > 15, `Scan findet nur ${seen} Stellen`);
});

test('Buchwechsel schliesst eine offene Rückfrage mit «Abbrechen»', async () => {
  const { appChromeMethods } = await import('../../public/js/app/app-chrome.js');
  const answers = [];
  const ctx = { ...appChromeMethods, $refs: {}, confirmDialog: { open: true }, _confirmDialogResolve: (v) => answers.push(v) };
  ctx._dismissConfirmDialog();
  assert.deepEqual([...new Set(answers)], [null]);
});
