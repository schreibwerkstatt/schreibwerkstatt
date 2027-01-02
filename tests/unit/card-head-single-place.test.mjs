// Gate fuer den Kartenkopf (DESIGN.md «Karten (.card)»):
//   1. Schliessen-× (`.btn-card-close` oder ×-Ghost im Kopf) nur an Neben-Karten
//      (`aside-split-aside` mit eigenem Offen-Zustand). Hauptkarten schliessen
//      ueber Navigation/Kachel. Ausnahmen mit Grund in MAIN_CLOSE_ALLOW.
//   2. Jede Neben-Karte mit eigenem Offen-Zustand hat ein ×.
//   3. Kein Close-Handler ruft `$app.toggleXxxCard()` (Refresh-Falle bei
//      `onReclick: 'refresh'`).
//   4. Untertitel nur als `.card-subline`, nie `.card-subtitle`.
//   5. Kein drittes Umschalter-Muster neben `.tabs` und `.seg-toggle`.
//   6. Jede Leiste neben dem Editor nennt ueber dem Titel ihren Ort (`.card-eyebrow`).
//   7. Jede buchbezogene Karte nennt dort das Buch.
//   8. Knoepfe im Kopf sind `icon-btn--ghost` und stehen in `.card-actions`, nie direkt
//      in `.card-header-aside`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertNoStale, htmlElements, stripHtmlComments } from './_helpers/scan.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;
const PARTIALS = join(ROOT, 'public/partials');
const read = (f) => readFileSync(join(PARTIALS, f), 'utf8');
const files = readdirSync(PARTIALS).filter((f) => f.endsWith('.html'));

const MAIN_CLOSE_ALLOW = {
  'share-links.html': 'Teilen-Karte: das × fuehrt zurueck zum Abschnitt/Kapitel, von dem aus geteilt wurde (closeShareLinks)',
  'onboarding.html': 'Einfuehrung: das × blendet sie dauerhaft aus (dismiss), einziger Weg dazu',
};
// Neben-Karten ohne eigenen Offen-Zustand (fester Teil der Hauptkarte).
const ASIDE_NO_CLOSE = {
  'tagebuch-rueckblick-overview.html': 'Kalender-Leiste ist Navigation der Rueckblick-Karte selbst, kein eigenes Panel',
};

// Oeffnendes Tag der Kartenwurzel (erstes `class="card card--…"`).
function cardRoot(src) {
  const m = src.match(/<div[^>]*\bclass="card card--[^"]*"[^>]*>/);
  return m ? m[0] : null;
}
// Kopf = alles vom Kartenwurzel-Tag bis zum Ende des ersten `.card-header`-Blocks
// (grob: bis zur ersten Leerzeile nach `card-header`).
function headOf(src) {
  const i = src.indexOf('class="card-header');
  if (i < 0) return '';
  const rest = src.slice(i);
  const end = rest.search(/\n\s*\n/);
  return end > 0 ? rest.slice(0, end) : rest.slice(0, 2500);
}
const hasClose = (head) => /btn-card-close|icons\.svg#x"/.test(head);

test('× im Kopf nur an Neben-Karten', () => {
  const bad = [];
  for (const f of files) {
    const src = read(f);
    const root = cardRoot(src);
    if (!root || /aside-split-aside/.test(root) || MAIN_CLOSE_ALLOW[f]) continue;
    if (hasClose(headOf(src))) bad.push(f);
  }
  assert.deepEqual(bad, [], 'Hauptkarte mit Schliessen-× — schliesst ueber Navigation/Kachel (DESIGN.md «Karten»):\n' + bad.join('\n'));
});

test('jede Neben-Karte mit eigenem Offen-Zustand hat ein ×', () => {
  const bad = [];
  for (const f of files) {
    const src = read(f);
    const root = cardRoot(src);
    if (!root || !/aside-split-aside/.test(root) || ASIDE_NO_CLOSE[f]) continue;
    if (!/btn-card-close/.test(src)) bad.push(f);
  }
  assert.deepEqual(bad, [], 'Neben-Karte ohne `.btn-card-close`:\n' + bad.join('\n'));
});

test('kein Close-Handler ueber toggleXxxCard()', () => {
  const bad = [];
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      if (/(btn-card-close|icons\.svg#x")/.test(line) && /@click="\$app\.toggle\w+Card\(\)"/.test(line)) bad.push(`${f}:${i + 1}`);
    });
  }
  // Mehrzeilige Knoepfe: Klasse und Handler stehen in derselben Zeile wie `btn-card-close`.
  for (const f of files) {
    for (const m of read(f).matchAll(/class="btn-card-close"\s+@click="\$app\.toggle\w+Card\(\)"/g)) bad.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], 'Schliessen ueber den Toggle (Refresh-Falle) — closeCard bzw. den Offen-Zustand der Neben-Karte nutzen:\n' + bad.join('\n'));
});

test('jede Leiste nennt im Kopf ueber dem Titel ihren Ort (.card-eyebrow)', () => {
  const bars = files.filter((f) => /x-data="\{ asideHere:/.test(read(f)));
  assert.ok(bars.length >= 5, 'Leisten nicht gefunden: ' + bars.join(', '));
  const bad = bars.filter((f) => !/class="card-header-titlebar">\s*<span class="card-eyebrow"/.test(read(f)));
  assert.deepEqual(bad, [], 'Leiste ohne Ort: `.card-eyebrow` als erstes Element der Titelspalte (Abschnitt, Kapitel oder Buch):\n' + bad.join('\n'));
});

const ELEMENTS = files.flatMap((f) => htmlElements(stripHtmlComments(read(f))).map((e) => Object.assign(e, { file: f })));
const within = (e, hit) => { for (let p = e.parent; p; p = p.parent) if (hit(p)) return true; return false; };

test('jede buchbezogene Karte nennt ueber dem Titel das Buch', () => {
  const NO_BOOK = {
    'autorenprofil.html': 'gehoert zum Konto, nennt den Namen',
    'my-books.html': 'alle Buecher',
    'my-stats.html': 'gehoert zum Konto, nennt den Namen',
    'user-settings.html': 'gehoert zum Konto, nennt den Namen',
    'help.html': 'Hilfe zur App',
    'onboarding.html': 'Einfuehrung in die App',
    'folder-import.html': 'legt Buecher erst an',
    'editor-notebook.html': 'der Titel ist der Abschnitt, der Seitenbaum zeigt das Buch',
  };
  // Leisten nennen ihren Ort (Test darueber); Admin-Karten haben kein Buch.
  const roots = ELEMENTS.filter((e) => e.cls[0] === 'card' && /^card--/.test(e.cls[1] || '') && !e.cls.includes('aside-split-aside'));
  assert.ok(roots.length > 50, 'Karten nicht gefunden');
  const seen = new Set();
  const bad = roots.filter((root) => !ELEMENTS.some((e) => e.file === root.file && e.cls.includes('card-eyebrow')
    && /x-text="[^"]*selectedBookName/.test(e.attrs) && within(e, (p) => p === root)))
    .filter((root) => !root.file.startsWith('admin-'))
    .filter((root) => { seen.add(root.file); return !(root.file in NO_BOOK); })
    .map((root) => `${root.file}:${root.line}`);
  assert.deepEqual(bad, [], 'Karte ohne Buchname: `.card-eyebrow` als erstes Element der Titelspalte (karten-layout.md)');
  assertNoStale(NO_BOOK, seen);
});

test('Knoepfe im Kartenkopf sind Ghost und stehen in .card-actions', () => {
  const inHead = ELEMENTS.filter((e) => e.cls.includes('icon-btn') && within(e, (p) => p.cls.includes('card-header')));
  assert.ok(inHead.length > 50, 'Kopf-Knoepfe nicht gefunden');
  const bad = [
    ...inHead.filter((e) => !e.cls.includes('icon-btn--ghost')).map((e) => `${e.file}:${e.line}  umrandeter .icon-btn`),
    ...ELEMENTS.filter((e) => e.parent?.cls.includes('card-header-aside') && (e.cls.includes('icon-btn') || (e.tag === 'button' && !e.cls.includes('btn-card-close'))))
      .map((e) => `${e.file}:${e.line}  Knopf direkt in .card-header-aside`),
  ];
  assert.deepEqual(bad, [], bad.join('\n'));
});

test('Untertitel nur als .card-subline', () => {
  const bad = files.filter((f) => /\bcard-subtitle\b/.test(read(f)));
  assert.deepEqual(bad, []);
});

test('kein drittes Umschalter-Muster', () => {
  const bad = [];
  for (const f of files) {
    if (/class="[^"]*\b[\w-]+-mode-btn\b/.test(read(f))) bad.push(`${f}: *-mode-btn`);
    if (/class="[^"]*\b[\w-]+-segmented-btn\b/.test(read(f))) bad.push(`${f}: *-segmented-btn`);
  }
  assert.deepEqual(bad, [], 'eigener Umschalter — `.tabs` (Ansicht) oder `.seg-toggle` (Wert):\n' + bad.join('\n'));
});

test('Allowlists nicht verwaist', () => {
  const stale = [...Object.keys(MAIN_CLOSE_ALLOW), ...Object.keys(ASIDE_NO_CLOSE)].filter((f) => !files.includes(f));
  assert.deepEqual(stale, []);
});
