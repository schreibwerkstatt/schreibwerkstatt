// Lesbarkeit eines Texts (LIX + Flesch der Buchsprache) — das eine Original für
// den Abschnittswert in page_stats (lib/page-index.js#computeStyleStats) und die
// Lesbarkeit je Absatz im Notebook-Editor (editor/notebook/readability-gutter.js).
// Pur, ohne DOM: der Server lädt die Datei per require().
//
// Zählregeln (müssen für beide Konsumenten identisch sein, sonst widerspricht
// der Absatz dem Abschnitt):
//   - Sätze und Satzwörter aus derselben Zerlegung wie Satzlänge/P90
//     (shared/sentence-split.js#sentenceRanges); Sätze ohne Wort zählen nicht.
//   - Silben und lange Wörter (> 6 Buchstaben ohne Apostroph) aus dem Wort-Scan
//     über den ganzen Text.
//   - LIX = Satzwörter/Sätze + lange Wörter·100/Satzwörter;
//     Flesch = Formel des Sprachprofils (DE Amstad, EN Reading Ease) mit
//     Scan-Wörtern/Sätze und Silben/Scan-Wörter. Beide auf eine Stelle gerundet.
// Änderung hier ⇒ METRICS_VERSION in lib/page-index.js erhöhen.

import { sentenceRanges, STYLE_WORD_RE, styleWordKey, styleWordLength } from './sentence-split.js';
import { styleProfile, styleLanguage } from './style-lang.js';

const _round1 = (x) => Math.round(x * 10) / 10;

/** Wortlisten je Satz (leere Sätze verworfen) — dieselbe Form, die
 *  computeStyleStats für Satzlänge und Satzanfänge braucht. */
export function sentenceWordLists(text) {
  return sentenceRanges(text)
    .map(([a, b]) => text.slice(a, b).match(STYLE_WORD_RE) || [])
    .filter(w => w.length > 0);
}

/**
 * LIX/Flesch eines Texts. `sentenceWords` darf ein Aufrufer mitgeben, der die
 * Zerlegung ohnehin schon hat (computeStyleStats), sonst wird sie hier gebaut.
 * @returns {{ words:number, sentences:number, lix:number|null, flesch:number|null }}
 *   `words` = Wörter des Scans (Nenner der Mindestlänge im Editor).
 */
export function textReadability(text, language, { sentenceWords } = {}) {
  const src = String(text || '');
  const lists = sentenceWords || sentenceWordLists(src);
  const totalSentences = lists.length;
  let totalWords = 0;
  for (const w of lists) totalWords += w.length;

  const lang = styleProfile(language);
  let scanWords = 0;
  let syllables = 0;
  let longWords = 0;
  const re = new RegExp(STYLE_WORD_RE.source, STYLE_WORD_RE.flags);
  let m;
  while ((m = re.exec(src)) !== null) {
    scanWords++;
    syllables += lang.countSyllables(styleWordKey(m[0]));
    if (styleWordLength(m[0]) > 6) longWords++;
  }

  const lix = (totalWords > 0 && totalSentences > 0)
    ? _round1((totalWords / totalSentences) + (longWords * 100) / totalWords)
    : null;
  const flesch = (scanWords > 0 && totalSentences > 0)
    ? _round1(lang.flesch(scanWords / totalSentences, syllables / scanWords))
    : null;
  return { words: scanWords, sentences: totalSentences, lix, flesch };
}

// ── Ampel je Absatz ─────────────────────────────────────────────────────────
//
// Mindestlänge: darunter trägt ein Absatz keinen Wert. Eine Dialogzeile aus
// sechs Wörtern liefert LIX 6 oder 60 je nachdem, ob ein Kompositum darin steht —
// statistisch Rauschen, im Editor aber eine rote Marke.
export const READABILITY_MIN_WORDS = 30;

// Schwellen auf LIX (sprachübergreifend definiert, Björnsson). Englischer Text
// liegt bei gleichem Anspruch systematisch tiefer (kürzere Wörter), darum je
// Sprache verschoben. `warn` = gelb (schwer), `bad` = rot (sehr schwer).
// Skala DE aus stil.tip.lix: 50–60 schwer, > 60 sehr schwer.
export const READABILITY_LIX_THRESHOLDS = Object.freeze({
  de: Object.freeze({ warn: 50, bad: 60 }),
  en: Object.freeze({ warn: 45, bad: 55 }),
});

/** Ampelstufe eines Absatzes: 'bad' | 'warn' | 'ok' | null (zu kurz/kein Wert). */
export function readabilityLevel(r, language) {
  if (!r || r.lix == null || r.words < READABILITY_MIN_WORDS) return null;
  const t = READABILITY_LIX_THRESHOLDS[styleLanguage(language)];
  if (r.lix > t.bad) return 'bad';
  if (r.lix > t.warn) return 'warn';
  return 'ok';
}
