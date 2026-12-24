// Vergleichsschlüssel der Wortwiederholung: Grundform (Lemma) statt Wortform —
// «Hauses» und «Haus», «ging» und «gehen» sind dieselbe Wiederholung. Eine
// Regel für die Stil-Heatmap (lib/page-index.js#computeStyleStats) und die
// Live-Stilmarkierungen (./style-analysis.js#analyzeStyleText). Nur Deutsch;
// ohne Lexikon (englisches Buch, Lexikon nicht geladen) bleibt der Schlüssel
// die Wortform.
//
// Schreibweise als Wortart-Hinweis wie in der Wortschatz-Analyse (./lemma.js):
// mitten im Satz gross → Nomen-Lesart («Sucht»), klein → kleine Lesart
// («sucht» → suchen), am Satzanfang beide.
//
// Mehrdeutig («dachte» → denken | dachen, «weiß» → wissen | weiß): die
// Wortschatz-Analyse entscheidet über die Evidenz des ganzen Buchs, die das
// Sichtband der Stilmarkierungen nicht hat. Hier darum deterministisch und für
// beide gleich: die Wortform selbst, keine geratene Grundform. Ebenso, wenn die
// eindeutige Grundform ihrerseits eine mehrdeutige Wortform ist («weiße» → weiß,
// «weiß» auch wissen) — sonst fielen «Er weiß es» und «die weiße Wand» zusammen,
// in ß- wie in ss-Schreibung.

import { foldSharpS } from './fold-sharp-s.js';
import { sentenceRanges, STYLE_WORD_RE } from './sentence-split.js';

/** Zeichen-Offsets der ersten Wörter je Satz (Satzanfang = kein Wortart-Hinweis). */
export function sentenceStartOffsets(text, ranges = sentenceRanges(text)) {
  const out = new Set();
  const re = new RegExp(STYLE_WORD_RE.source, 'gu');
  for (const [a, b] of ranges) {
    re.lastIndex = a;
    const m = re.exec(text);
    if (m && m.index < b) out.add(m.index);
  }
  return out;
}

/** Die eine Grundform (kleingeschrieben) oder null, wenn mehrdeutig. «Gehen»/
 *  «gehen» sind für die Wiederholung dasselbe Wort. */
function _single(lemmas) {
  const keys = new Set(lemmas.map(l => l.key.toLowerCase()));
  return keys.size === 1 ? [...keys][0] : null;
}

/** Ist die Wortform mehrdeutig (mehr als eine Grundform)? */
function _ambiguous(c) {
  return c.how !== 'unknown' && new Set(c.lemmas.map(l => l.key.toLowerCase())).size > 1;
}

/**
 * Schlüssel-Funktion über einem Lemmatisierer (./lemma.js#createLemmatizer).
 * @returns {null | ((key: string, raw: string, atSentenceStart: boolean) => string)}
 *   `key` = Stil-Schlüssel (kleingeschrieben), `raw` = Schreibweise im Text.
 *   Rückgabe kleingeschrieben wie die Wortformen: für die Wiederholung sind
 *   «das Leben» und «leben» dasselbe Wort (anders als in den Wortschatz-Listen).
 *   Gecacht je Schlüssel und Hinweis; der Cache wird ab `maxEntries` Einträgen
 *   geleert (ein Server-Prozess sieht den Wortschatz aller Bücher).
 *   `fn.cacheSize()` liefert die aktuelle Grösse (Tests).
 */
export function makeRepetitionKey(lemmatizer, { maxEntries = 20_000 } = {}) {
  if (!lemmatizer) return null;
  const cache = new Map();
  const fn = (key, raw, atSentenceStart) => {
    const hint = atSentenceStart ? null : (raw[0] !== raw[0].toLowerCase() ? 'cap' : 'lower');
    const ck = hint ? key + '\u0000' + hint : key;
    let r = cache.get(ck);
    if (r !== undefined) return r;
    const t = foldSharpS(key);
    const c = lemmatizer.candidates(t, hint, raw);
    r = key;
    if (c.how !== 'unknown') {
      const lemma = _single(c.lemmas);
      if (lemma && (lemma === t || !_ambiguous(lemmatizer.candidates(lemma, hint)))) r = lemma;
    }
    if (cache.size >= maxEntries) cache.clear();
    cache.set(ck, r);
    return r;
  };
  fn.cacheSize = () => cache.size;
  return fn;
}
