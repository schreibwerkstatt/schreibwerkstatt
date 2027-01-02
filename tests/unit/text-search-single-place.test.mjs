// Wörter, Namen und Zitate im Text finden nur über public/js/shared/text-search/
// (Server: lib/text-search.js). Gate: keine eigene Wortzerlegung, keine eigene
// Ganzwort-Regex, kein eigenes Regex-Escape daneben. Welche Funktion wofür: lib/CLAUDE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT, walk, rel, lineOf } from './_helpers/scan.mjs';
import { containsWord, wordRegex, words, wordSpans } from '../../public/js/shared/text-search/index.js';

const VERBOTEN = [
  [/\/\[\^?\\p\{L\}\\p\{N\}\]\+\/g?u/g, 'Wortzerlegung → words()/wordSpans()'],
  [/\(\?<!\[?\\\\p\{L\}/g, 'Ganzwort-Regex → wordRegex()/containsWord()'],
  [/\/\[\.\*\+\?\^\$\{\}/g, 'Regex-Escape → escapeRegex()'],
];

// Datei oder Ordner → warum die Regel dort nicht gilt.
const ERLAUBT = {
  'public/js/shared/text-search/': 'das Original',
  'public/js/utils/escape.js': 'das Original von escapeRegex',
  'lib/dialogformat-rules.js': 'Muster für Redezeichen und Inquit, kein Suchbegriff',
  'public/js/shared/style-lang.js': 'Passiv-Muster, kein Suchbegriff',
  'public/js/book/passage-highlight.js': 'umschliesst ein zusammengesetztes Muster, keinen Begriff',
  'public/js/avatar.js': 'Initialen: die Schreibung bleibt erhalten',
  'routes/jobs/finetune-export/': 'Trainingsdaten: eigene Regeln je Prüfung, Änderung nur mit Messlauf',
};

test('Wortsuche und Regex-Escape stehen nur im gemeinsamen Kern', () => {
  const treffer = [];
  for (const dir of ['lib', 'routes', 'db', 'public/js']) {
    for (const file of walk(join(REPO_ROOT, dir), '.js')) {
      const r = rel(file);
      if (r.includes('/dist/') || r.includes('/vendor/') || r.startsWith('db/migrations/')) continue;
      if (Object.keys(ERLAUBT).some(p => r.startsWith(p))) continue;
      const src = readFileSync(file, 'utf8');
      for (const [re, rat] of VERBOTEN) for (const m of src.matchAll(re)) treffer.push(`${r}:${lineOf(src, m.index)} ${rat}`);
    }
  }
  assert.deepEqual(treffer, [], `Über text-search lösen:\n  ${treffer.join('\n  ')}`);
});

test('words und wordSpans: Umlaute, Apostroph trennt, Stellen stimmen', () => {
  assert.deepEqual(words("Geht's, Café 7?"), ['geht', 's', 'café', '7']);
  assert.deepEqual(words(null), []);
  const t = 'Öde Räume';
  assert.deepEqual(wordSpans(t).map(s => t.slice(s.start, s.end)), ['Öde', 'Räume']);
});

test('containsWord: Genitiv, Wortanfang, Zahlen, leerer Begriff', () => {
  for (const s of ['Annas Haus', "Anna's Haus", 'Anna’ Haus', 'Anna']) assert.ok(containsWord(s, 'Anna', { genitive: true }), s);
  assert.ok(!containsWord('Annas Haus', 'Anna'));
  assert.ok(!containsWord('Annabel', 'Anna', { genitive: true }));
  assert.ok(containsWord('Annabel', 'Anna', { prefix: true }));
  assert.ok(!containsWord('Anna2', 'Anna'));
  assert.ok(containsWord('Anna2', 'Anna', { boundary: 'letter' }));
  assert.ok(!containsWord('irgendetwas', ''));
});

test('wordRegex: mehrere Begriffe, Sonderzeichen wörtlich, Leerraum flexibel', () => {
  assert.equal('Ann, Anna und C++'.match(wordRegex(['Anna', 'C++'], { global: true })).length, 2);
  assert.ok(wordRegex('Alte Post', { flexSpace: true, ignoreCase: true }).test('die alte\npost'));
});

test('Namen: ß und ss sind dieselbe Schreibung, ausser wo die genaue zählt', () => {
  for (const [text, name] of [['Herr Strauss kam', 'Strauß'], ['Herr Strauß kam', 'Strauss'], ['HERR STRAUSS', 'Strauß'], ['HERR STRAUẞ', 'STRAUSS']]) {
    assert.ok(containsWord(text, name, { ignoreCase: true }), `${name} in «${text}»`);
  }
  assert.ok(containsWord('Strauss’ Hut', 'Strauß', { genitive: true }));
  assert.ok(!containsWord('Straussberg', 'Strauß'));
  assert.ok(!containsWord('Die Straße', 'Strasse', { ignoreCase: true, exactSpelling: true }));
});
