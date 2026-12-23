// Stoppwörter der Wortwiederholung — eine Menge für die Stil-Heatmap
// (lib/page-index.js#computeStyleStats) und die Live-Stilmarkierungen
// (./style-analysis.js#analyzeStyleText): kanonische Basisliste plus volle
// Funktionswortliste der Buchsprache. Die Basisliste allein ist bewusst knapp
// (sie filtert auch Figuren-Aliasse) und liess Grammatik wie «sich», «konnte»,
// «würde» als Wiederholung durch.

import { STOPWORDS_DE_BASE } from './stopwords-de.js';
import { STOPWORDS_EN_BASE } from './stopwords-en.js';
import { FUNCTION_WORDS_DE } from './function-words-de.js';
import { FUNCTION_WORDS_EN } from './function-words-en.js';

const SETS = {
  de: new Set([...STOPWORDS_DE_BASE, ...FUNCTION_WORDS_DE]),
  en: new Set([...STOPWORDS_EN_BASE, ...FUNCTION_WORDS_EN]),
};

/** Menge je Buchsprache ('en' → Englisch, sonst Deutsch). */
export function repetitionStopwords(language) {
  return language === 'en' ? SETS.en : SETS.de;
}

/** Ist der Stil-Schlüssel `w` (kleingeschrieben) ein Wiederholungs-Stoppwort?
 *  Die Funktionswortliste ist ß→ss gefaltet, der Stil-Schlüssel nicht. */
export function isRepetitionStopword(set, w) {
  return set.has(w) || (w.includes('ß') && set.has(w.replace(/ß/g, 'ss')));
}
