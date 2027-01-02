// Grössen-Limit der Doku (CLAUDE.md „Doku-Stil der Kontextdateien").
// WARUM: eine CLAUDE.md wird ungefragt geladen, ein Doc am Stück gelesen — beides
// kostet bei jeder Sitzung, und eine Regel in einer zu langen Datei geht unter.
//
// Geprüft wird (Zeichen, nicht Zeilen — die Absätze sind lang):
//   1. Root-CLAUDE.md, verschachtelte CLAUDE.md, DESIGN.md und docs/**/*.md bleiben
//      unter ihrem Deckel.
//   2. Ältere Überschreiter stehen mit eigenem Deckel knapp über ihrem Stand in
//      ALLOW: wer dort etwas ergänzt, räumt in derselben Datei auf.
//   3. Alle zusammen bleiben unter TOTAL_CAP: ohne ihn wächst die Doku durch
//      Aufteilen und neue Dateien weiter, obwohl jede einzelne unter ihrem Deckel liegt.
//   4. Ratsche: schrumpft ein Überschreiter, zieht sein Deckel nach; passt er
//      wieder unter den allgemeinen Deckel, fällt der Eintrag weg.
//
// Rot? Zuerst streichen, was der Code nicht mehr tut oder anderswo schon steht.
// Kontextdatei: Kurzregel behalten, Details in das verlinkte Doc verschieben.
// Doc: nach Themen in docs/<name>/ aufteilen (Muster docs/komplett.md), Inhalt
// und Anker mitziehen — nicht den Deckel anheben.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const CAPS = { root: 32000, nested: 12000, design: 32000, docs: 40000 };
// Nachschlageliste je Tabelle: wächst mit dem Schema, wird gezielt durchsucht.
const EXEMPT = new Set(['docs/erd.md']);
const ALLOW = {
  'docs/buchorganizer.md': 43000,
  'docs/caching.md': 58000,
  'docs/design/grundlagen.md': 48500,
  'docs/design/listen-tabellen.md': 55500,
  'docs/figur-werkstatt.md': 50000,
  'docs/komplett.md': 55000,
  'docs/komplett/figuren.md': 52000,
  'docs/komplett/pruefung.md': 57500,
  'docs/languagetool.md': 51000,
  'docs/motiv-werkstatt.md': 54000,
  'docs/notebook-editor/schreibhilfen.md': 42000,
  'docs/notebook-editor/tastatur.md': 42000,
  'docs/notebook-editor/toolbar.md': 41000,
  'docs/plot/board.md': 54000,
  'docs/publikation-export.md': 44000,
  'docs/recherche-chat.md': 59500,
  'docs/state-modell.md': 54000,
  'docs/testing.md': 41000,
  'docs/wortschatz.md': 43000,
  'public/CLAUDE.md': 21500,
};
// Gesamtbestand ohne EXEMPT. Nur senken, nie anheben.
const TOTAL_CAP = 3_940_000;
const TOTAL_SLACK = 50_000;
// So viel darf ein Eintrag über dem Stand liegen, bevor er nachgezogen werden muss.
const MAX_SLACK = 2000;
// Deckel zum Stand: 200 bis 700 Zeichen Luft, für Korrekturen, nicht für neue Abschnitte.
const pinned = (n) => Math.ceil((n + 200) / 500) * 500;

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.md'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0').filter((f) => f && existsSync(join(ROOT, f)));

function capOf(f) {
  if (EXEMPT.has(f)) return null;
  if (f === 'CLAUDE.md') return CAPS.root;
  if (f.endsWith('/CLAUDE.md')) return CAPS.nested;
  if (f === 'DESIGN.md') return CAPS.design;
  return f.startsWith('docs/') ? CAPS.docs : null;
}
const size = (f) => readFileSync(join(ROOT, f), 'utf8').length;

test('Kontextdateien und Docs bleiben unter ihrem Zeichen-Deckel', () => {
  assert.ok(files.includes('CLAUDE.md') && files.some((f) => f.startsWith('docs/')), 'Scan findet die Doku nicht');
  const bad = files.flatMap((f) => {
    const cap = ALLOW[f] ?? capOf(f);
    const n = cap === null ? 0 : size(f);
    return cap !== null && n > cap ? [`${f}: ${n} Zeichen, Deckel ${cap}`] : [];
  });
  assert.deepEqual(bad, [], `Doku zu gross — aufteilen oder kürzen, nicht den Deckel anheben:\n  ${bad.join('\n  ')}`);
});

test('Doku insgesamt wächst nicht, und der Gesamt-Deckel folgt nach unten', () => {
  const total = files.filter((f) => capOf(f) !== null).reduce((n, f) => n + size(f), 0);
  assert.ok(total <= TOTAL_CAP, `Doku insgesamt ${total} Zeichen, Deckel ${TOTAL_CAP} — im Doc des Bereichs streichen, was der Code selbst zeigt (Nacherzählung, Datei-/Testlisten)`);
  assert.ok(TOTAL_CAP - total <= TOTAL_SLACK, `Doku ist kleiner geworden — TOTAL_CAP auf ${Math.ceil((total + 5000) / 10000) * 10000} senken`);
});

test('Ausnahmen sind noch nötig', () => {
  const stale = Object.keys(ALLOW).filter((f) => !existsSync(join(ROOT, f)) || size(f) <= capOf(f));
  assert.deepEqual(stale, [], `Passt wieder unter den Deckel (oder fehlt) — Eintrag aus ALLOW streichen:\n  ${stale.join('\n  ')}`);
});

test('Ratsche: Deckel folgt der geschrumpften Datei', () => {
  const loose = Object.entries(ALLOW).flatMap(([f, cap]) => {
    if (!existsSync(join(ROOT, f))) return [];
    const n = size(f);
    return n > capOf(f) && cap - n > MAX_SLACK ? [`'${f}': ${pinned(n)},  (bisher ${cap})`] : [];
  });
  assert.deepEqual(loose, [], `Datei ist kleiner geworden — Deckel in ALLOW nachziehen:\n  ${loose.join('\n  ')}`);
});
