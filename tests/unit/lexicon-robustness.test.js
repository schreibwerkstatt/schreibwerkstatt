'use strict';
// Wortschatz-Analyse: die Fälle, an denen die Kennzahlen auf Prod etwas anderes
// massen als behauptet — Hapax-Quote über die Länge, englisches „I"/„a",
// Funktionswort-Bigramme, Genitiv kurzer Namen (docs/wortschatz.md).

const test = require('node:test');
const assert = require('node:assert/strict');

const { hapaxStats, hapaxRatio, mattr } = require('../../lib/lexicon/measures');
const { tokenize, tokenizeSegments, frequencies } = require('../../lib/lexicon/tokenize');
const { countNgrams, selectTop } = require('../../lib/lexicon/ngrams');
const { buildNameStopwords } = require('../../lib/lexicon/names');
const { stopwordsFor } = require('../../lib/lexicon/function-words');
const { analyzeBook } = require('../../lib/lexicon/analyze');

// Deterministischer Zipf-artiger Text: ein fester Wortvorrat, jedes Wort mit
// Gewicht 1/Rang, aus einem LCG gezogen. Längere Texte aus demselben Vorrat
// haben dieselbe „Stilistik", aber mehr Wiederholungen.
function zipfTokens(n, vocab = 5000, seed = 7) {
  const words = Array.from({ length: vocab }, (_, i) => 'w' + i.toString(36).padStart(3, 'a'));
  const cum = [];
  let acc = 0;
  for (let i = 0; i < vocab; i++) { acc += 1 / (i + 1); cum.push(acc); }
  let x = seed;
  const out = [];
  for (let k = 0; k < n; k++) {
    x = (x * 1103515245 + 12345) % 2147483648;
    const r = (x / 2147483648) * acc;
    let lo = 0, hi = vocab - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    out.push(words[lo]);
  }
  return out;
}

test('hapaxRatio: im Fenster längenrobust, über den ganzen Text nicht', () => {
  const short = zipfTokens(3000);
  const long = zipfTokens(60000);
  const globalShort = hapaxStats(frequencies(short)).hapax_ratio;
  const globalLong = hapaxStats(frequencies(long)).hapax_ratio;
  // Der Befund, der die Umstellung begründet: über den ganzen Text fällt die
  // Quote deutlich, nur weil der Text länger ist.
  assert.ok(globalShort - globalLong > 0.1, `Ganztext ${globalShort} → ${globalLong}`);
  const winShort = hapaxRatio(short).value;
  const winLong = hapaxRatio(long).value;
  assert.ok(Math.abs(winShort - winLong) < 0.02, `Fenster ${winShort} vs ${winLong}`);
});

test('hapaxRatio: gleiche Fenster-Logik wie MATTR, kurzer Text = Ganztext-Quote', () => {
  const toks = ['a', 'b', 'a', 'c'];
  const r = hapaxRatio(toks, 1000);
  assert.equal(r.window, 4);
  assert.equal(r.value, hapaxStats(frequencies(toks)).hapax_ratio);
  assert.equal(r.window, mattr(toks, 1000).window);
  assert.deepEqual(hapaxRatio([]), { value: null, window: 0 });
  // Fenster 2 über a b a: [a b] → 2/2, [b a] → 2/2.
  assert.equal(hapaxRatio(['a', 'b', 'a'], 2).value, 1);
  // Fenster 3 über a a b b: [a a b] → 1/2, [a b b] → 1/2.
  assert.equal(hapaxRatio(['a', 'a', 'b', 'b'], 3).value, 0.5);
});

test('tokenize: englisch behält „I" und „a", deutsch keine Einzelbuchstaben', () => {
  const text = "I think a dog's life is good. Ich sah ihn z. B. dort.";
  assert.deepEqual(tokenize(text, 'en').slice(0, 5), ['i', 'think', 'a', "dog's", 'life']);
  assert.equal(tokenize(text, 'de').includes('i'), false);
  assert.equal(tokenize(text).includes('a'), false, 'ohne Sprache: keine Ausnahme');
  assert.equal(tokenize('B and z', 'en').length, 1, 'andere Einzelbuchstaben bleiben draussen');
  assert.deepEqual(tokenizeSegments('I ran. A cat sat.', 'en'), [['i', 'ran'], ['a', 'cat', 'sat']]);
});

test('analyzeBook: englische Ich-Erzählung zählt „I" — Dichte und Wendungen', async () => {
  const html = '<p>I said I would go. I don\'t want to stay. I don\'t want to leave.</p>'
    + '<p>I don\'t want to know. I took a seat and a cup.</p>';
  const r = await analyzeBook([{ page_id: 1, chapter_id: null, html }], { language: 'en' });
  assert.equal(r.freq.get('i'), 6);
  assert.equal(r.freq.get('a'), 2);
  assert.ok(r.phrases.some(p => p.phrase === "I don't want to"), 'die Wendung mit „I", wie im Text geschrieben');
});

test('selectTop: Bigramm braucht ein Inhaltswort, längere Wendungen nicht', () => {
  const stop = stopwordsFor('de');
  const isContentWord = (t) => !stop.has(t);
  const seg = (s) => s.split(' ');
  const segments = [];
  for (let i = 0; i < 5; i++) {
    segments.push(seg('er war in der küche'), seg('hie und da'), seg('mit einem ruck'));
  }
  const counted = countNgrams(segments, { maxN: 3 });
  const all = selectTop(counted, { limitPerN: 50 }).map(r => r.phrase);
  assert.ok(all.includes('in der'), 'ohne Prädikat: alte Auswahl');
  const picked = selectTop(counted, { limitPerN: 50, isContentWord }).map(r => r.phrase);
  for (const p of ['in der', 'er war', 'mit einem']) assert.ok(!picked.includes(p), p);
  for (const p of ['der küche', 'einem ruck', 'hie und da', 'mit einem ruck', 'in der küche']) {
    assert.ok(picked.includes(p), p);
  }
});

test('buildNameStopwords: Genitiv auch bei dreibuchstabigen Namen', () => {
  const set = buildNameStopwords(['Tom', 'Eva Berger', 'Der Alte', 'von Arx'], ['berger', 'alte']);
  for (const w of ['toms', "tom's", 'evas', "eva's", 'berger', 'bergers']) assert.ok(set.has(w), w);
  // Kleingeschriebene Zusätze und Artikel sind keine Namen.
  for (const w of ['vons', 'ders', "der's"]) assert.equal(set.has(w), false, w);
  // Ein dreibuchstabiger Name selbst ist kein Wortlisten-Kandidat (ab 4 Zeichen).
  assert.equal(set.has('tom'), false);
});
