// Live-Stilmarkierungen: Erkennung (public/js/shared/style-analysis.js).
// Kern-Invariante: Füllwort-, Adverb- und Passiv-Treffer (Adverb und Passiv
// teilen sich die Kategorie `weak`, unterschieden über `rule`) zählen genau die
// Stellen, die die Stil-Heatmap zählt (lib/page-index.js#computeStyleStats) —
// eine Quelle, keine zweite Liste im Browser.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  analyzeStyleText, normalizeStyleMarkPrefs, nameStopwords,
  STYLE_KINDS, SENTENCE_MAX, REP_WINDOW,
} from '../../public/js/shared/style-analysis.js';

const require = createRequire(import.meta.url);
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const { computeStyleStats } = require('../../lib/page-index.js');

const count = (hits, kind) => hits.filter(h => h.kind === kind).length;
const countRule = (hits, rule) => hits.filter(h => h.kind === 'weak' && h.rule === rule).length;

const SAMPLES_DE = [
  'Eigentlich wollte sie nur kurz gehen. Er war wirklich sehr müde, irgendwie halt.',
  'Das Haus wurde gestern verkauft. Die Briefe werden morgen abgeholt, glücklicherweise.',
  'Dr. Meier kam um 14.30 Uhr, d. h. z. B. pünktlich. Er sagte: «Na?» Dann ging er schliesslich.',
  'Kapitel Eins\nSie ging langsam nach Hause, plötzlich blieb sie stehen. Vielleicht war es eben doch zu spät.',
];
const SAMPLES_EN = [
  'She just really wanted to leave. It was basically over, honestly.',
  'The letter was never told to anyone. The house was quickly sold and the cars were taken.',
  "He couldn't sleep. Perhaps it was simply too late; anyway, he was tired.",
];

for (const [lang, samples] of [['de', SAMPLES_DE], ['en', SAMPLES_EN]]) {
  for (const text of samples) {
    test(`Heatmap-gleich (${lang}): ${text.slice(0, 40)}…`, () => {
      const stats = computeStyleStats(text, { language: lang });
      const hits = analyzeStyleText(text, { language: lang });
      assert.equal(count(hits, 'filler'), stats.filler_count, 'Füllwörter');
      assert.equal(countRule(hits, 'adverb'), stats.adverb_count, 'Adverbien');
      assert.equal(countRule(hits, 'passive'), stats.passive_count, 'Passiv');
      assert.equal(count(hits, 'weak'), stats.adverb_count + stats.passive_count, 'Adverb & Passiv');
    });
  }
}

test('Treffer-Offsets zeigen auf das Wort im Text', () => {
  const text = 'Er war wirklich müde. Das Haus wurde verkauft.';
  const hits = analyzeStyleText(text, { language: 'de' });
  const byKind = (k) => hits.filter(h => h.kind === k).map(h => text.slice(h.start, h.end));
  assert.deepEqual(byKind('filler'), ['wirklich']);
  assert.deepEqual(hits.filter(h => h.rule === 'passive').map(h => text.slice(h.start, h.end)), ['wurde']);
});

test('EN-Passiv markiert Hilfsverb bis Partizip', () => {
  const text = 'The letter was never told to anyone.';
  const [p] = analyzeStyleText(text, { language: 'en', cats: { filler: false, long: false, repeat: false } });
  assert.equal(text.slice(p.start, p.end), 'was never told');
});

test('Langer Satz: Wortzahl wie die Heatmap-Satzlänge, Schwelle exklusiv', () => {
  const words = Array.from({ length: 21 }, (_, i) => 'Wort' + String.fromCharCode(97 + (i % 26))).join(' ');
  const text = `Kurz. ${words}.`;
  const lens = JSON.parse(computeStyleStats(text, { language: 'de' }).sentence_lens);
  const only = { filler: false, weak: false, repeat: false };
  const hits = analyzeStyleText(text, { language: 'de', cats: only, sentenceMax: 20 });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].words, lens[1]);
  assert.equal(text.slice(hits[0].start, hits[0].end), words + '.');
  assert.equal(analyzeStyleText(text, { language: 'de', cats: only, sentenceMax: 21 }).length, 0);
});

test('Langer Satz: Absatzgrenze beendet den Satz', () => {
  const block = Array.from({ length: 15 }, () => 'Haus').join(' ');
  const only = { filler: false, weak: false, repeat: false };
  assert.equal(analyzeStyleText(`${block}\n${block}`, { cats: only, sentenceMax: 20 }).length, 0);
  assert.equal(analyzeStyleText(`${block} ${block}`, { cats: only, sentenceMax: 20 }).length, 1);
});

test('Wiederholung: im Fenster beide Stellen, ausserhalb keine', () => {
  const only = { filler: false, weak: false, long: false };
  const gap = (n) => Array.from({ length: n }, (_, i) => 'x' + i).join(' ');
  const near = `Der Garten lag still. ${gap(5)} Im Garten blühte nichts.`;
  const hits = analyzeStyleText(near, { cats: only, repWindow: 20 });
  assert.deepEqual(hits.map(h => near.slice(h.start, h.end)), ['Garten', 'Garten']);
  const far = `Der Garten lag still. ${gap(30)} Im Garten blühte nichts.`;
  assert.equal(analyzeStyleText(far, { cats: only, repWindow: 20 }).length, 0);
});

test('Wiederholung: Stoppwörter, kurze Wörter und Namen zählen nicht', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Anna sagte nicht viel. Anna sagte nicht viel. Und und und.';
  const hits = analyzeStyleText(text, { cats: only, extraStopwords: nameStopwords(['Anna Berg']) });
  assert.deepEqual([...new Set(hits.map(h => h.token))], ['sagte', 'viel']);
});

test('Wiederholung: Kette über Absatzgrenzen markiert jede Stelle einmal', () => {
  const only = { filler: false, weak: false, long: false };
  const text = 'Licht.\nLicht.\nLicht.';
  const hits = analyzeStyleText(text, { cats: only });
  assert.equal(hits.length, 3);
  assert.equal(new Set(hits.map(h => h.start)).size, 3);
});

test('Kategorien einzeln abschaltbar', () => {
  const text = 'Er war wirklich sehr müde. Das Haus wurde verkauft.';
  for (const k of STYLE_KINDS) {
    const hits = analyzeStyleText(text, { cats: { [k]: false }, sentenceMax: 20 });
    assert.equal(count(hits, k), 0, k);
  }
});

test('normalizeStyleMarkPrefs: Default aus, Grenzen geklemmt, fremde Keys bleiben', () => {
  const d = normalizeStyleMarkPrefs(null);
  assert.equal(d.enabled, false);
  assert.equal(d.sentenceMax, SENTENCE_MAX.def);
  assert.equal(d.repWindow, REP_WINDOW.def);
  assert.ok(STYLE_KINDS.every(k => d.cats[k] === true));
  const p = normalizeStyleMarkPrefs({ enabled: true, sentenceMax: 99, repWindow: 1, cats: { long: false }, readability: true });
  assert.equal(p.sentenceMax, SENTENCE_MAX.max);
  assert.equal(p.repWindow, REP_WINDOW.min);
  assert.equal(p.cats.long, false);
  assert.equal(p.readability, true);
});

test('Genau vier Kategorien; Adverb und Passiv teilen sich `weak`', () => {
  assert.deepEqual([...STYLE_KINDS], ['filler', 'weak', 'long', 'repeat']);
  const text = 'Er ging langsam. Das Haus wurde verkauft.';
  const hits = analyzeStyleText(text, { language: 'de', cats: { filler: false, long: false, repeat: false } });
  assert.deepEqual(hits.map(h => [h.kind, h.rule, text.slice(h.start, h.end)]),
    [['weak', 'adverb', 'langsam'], ['weak', 'passive', 'wurde']]);
});

test('normalizeStyleMarkPrefs: alte Schalter adverb/passive → weak (an, wenn einer an war)', () => {
  const norm = (cats) => normalizeStyleMarkPrefs({ enabled: true, cats }).cats;
  assert.equal(norm({ adverb: false, passive: false }).weak, false);
  assert.equal(norm({ adverb: true, passive: false }).weak, true);
  assert.equal(norm({ adverb: false, passive: true }).weak, true);
  assert.equal(norm({ adverb: false }).weak, true, 'fehlender Schalter = an');
  assert.equal(norm({ weak: false, adverb: true }).weak, false, 'neuer Key gewinnt');
  const c = norm({ adverb: false, passive: false, long: false });
  assert.deepEqual(Object.keys(c).sort(), ['filler', 'long', 'repeat', 'weak']);
  assert.equal(c.long, false);
});
