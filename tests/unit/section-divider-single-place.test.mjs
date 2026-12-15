// Gate fuer den Section-Trenner im Formular (DESIGN.md „Section-Trenner
// innerhalb des Forms", public/CLAUDE.md): eine Gruppe von Formularzeilen
// bekommt ihren Titel ausschliesslich als `.card-form-section-divider`
// (Linie oben + Titelschrift); ein erklaerender Satz zur Gruppe statt eines
// Titels zusaetzlich `--note`.
//
// Geprueft wird:
//   1. Jeder Trenner traegt seinen Text als literalen i18n-Key; Titel (kurz,
//      ohne Satzzeichen am Ende) stehen ohne `--note`, Saetze mit `--note`.
//   2. Ausserhalb von form-elements.css setzt kein CSS Schrift-/Farb-Optik
//      auf den Trenner — Abweichungen tragen nur Abstand/Linie.
//   3. Keine zweite Klasse `card-form-(section|group)-…` fuer dieselbe Rolle.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JS_DIR, assertLookOnlyIn, cssSources, htmlFiles, lineOf, rel } from './_helpers/scan.mjs';

const OWNER_CSS = 'public/css/components/card-form/form-elements.css';
const DE = JSON.parse(readFileSync(join(JS_DIR, 'i18n', 'de.json'), 'utf8'));

const BASE = 'card-form-section-divider';
const NOTE = `${BASE}--note`;
const LOOK_PROPS = /^(color|font-size|font-style|font-weight|font-family|text-transform|letter-spacing)$/;
// Ein Titel ist kurz und endet nicht wie ein Satz.
const TITLE_MAX = 40;
const isSentence = (s) => s.length > TITLE_MAX || /[.!?:]$/.test(s.trim());

test('Trenner: Titel ohne --note, erklaerender Satz mit --note', () => {
  const bad = [];
  const re = /<\w+\b[^>]*?\bclass="([^"]*)"[^>]*>/gs;
  for (const file of htmlFiles()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(re)) {
      const classes = m[1].split(/\s+/);
      if (!classes.includes(BASE)) continue;
      const at = `${rel(file)}:${lineOf(src, m.index)}`;
      const key = (m[0].match(/\$app\.t\('([^']+)'\)/) || [])[1];
      if (!key || !(key in DE)) { bad.push(`${at}  Text nicht als literaler i18n-Key auffindbar`); continue; }
      const sentence = isSentence(DE[key]);
      const hasNote = classes.includes(NOTE);
      if (sentence && !hasNote) bad.push(`${at}  „${DE[key]}" ist ein Satz — \`${NOTE}\` dazusetzen`);
      if (!sentence && hasNote) bad.push(`${at}  „${DE[key]}" ist ein Titel — \`${NOTE}\` entfernen`);
    }
  }
  assert.deepEqual(bad, [], 'Section-Trenner falsch eingesetzt:\n' + bad.join('\n'));
});

test('Optik des Trenners nur in form-elements.css', () => {
  assertLookOnlyIn({
    target: BASE, props: LOOK_PROPS, owners: [OWNER_CSS],
    message: `Die Schrift des Section-Trenners kommt aus ${OWNER_CSS} — Feature-CSS traegt nur Abstand/Linie:`,
  });
});

test('Kein zweiter Gruppen-Titel neben card-form-section-divider', () => {
  const bad = [];
  const allowed = new Set([BASE, NOTE]);
  const isRival = (c) => /^card-form-(section|group)(-|$)/.test(c) && !allowed.has(c);
  for (const file of htmlFiles()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\bclass="([^"]*)"/g)) {
      for (const c of m[1].split(/\s+/).filter(isRival)) bad.push(`${rel(file)}:${lineOf(src, m.index)}  ${c}`);
    }
  }
  for (const { rel: r, text } of cssSources()) {
    for (const m of text.matchAll(/\.(card-form-[\w-]+)/g)) {
      if (isRival(m[1])) bad.push(`${r}:${lineOf(text, m.index)}  .${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], `Gruppen-Titel im Formular nur als \`${BASE}\`:\n` + bad.join('\n'));
});
