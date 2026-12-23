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
// Mehrdeutig («dachte» → denken | dachen): die Wortschatz-Analyse entscheidet
// über die Evidenz des ganzen Buchs, die das Sichtband der Stilmarkierungen
// nicht hat. Hier darum deterministisch und für beide gleich: das Wort selbst,
// wenn es eine der Grundformen ist, sonst die alphabetisch erste.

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

function _pick(lemmas, t) {
  if (lemmas.length === 1) return lemmas[0].key;
  const self = lemmas.find(l => l.key.toLowerCase() === t);
  if (self) return self.key;
  let best = lemmas[0].key;
  for (const l of lemmas) if (l.key < best) best = l.key;
  return best;
}

/**
 * Schlüssel-Funktion über einem Lemmatisierer (./lemma.js#createLemmatizer).
 * @returns {null | ((key: string, raw: string, atSentenceStart: boolean) => string)}
 *   `key` = Stil-Schlüssel (kleingeschrieben), `raw` = Schreibweise im Text.
 *   Rückgabe kleingeschrieben wie die Wortformen: für die Wiederholung sind
 *   «das Leben» und «leben» dasselbe Wort (anders als in den Wortschatz-Listen).
 *   Gecacht je Schlüssel und Hinweis — der Wortschatz eines Abschnitts ist klein.
 */
export function makeRepetitionKey(lemmatizer) {
  if (!lemmatizer) return null;
  const cache = new Map();
  return (key, raw, atSentenceStart) => {
    const hint = atSentenceStart ? null : (raw[0] !== raw[0].toLowerCase() ? 'cap' : 'lower');
    const ck = hint ? key + '\u0000' + hint : key;
    let r = cache.get(ck);
    if (r !== undefined) return r;
    const t = foldSharpS(key);
    const c = lemmatizer.candidates(t, hint, raw);
    r = c.how === 'unknown' ? key : _pick(c.lemmas, t).toLowerCase();
    cache.set(ck, r);
    return r;
  };
}
