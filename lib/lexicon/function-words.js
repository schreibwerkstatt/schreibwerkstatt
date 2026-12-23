'use strict';
// Stoppwort-Menge der Wortschatz-Analyse: kanonische Basisliste
// (lib/stopwords-de.js) plus volle Funktionswortliste. Die Liste selbst liegt in
// public/js/shared/function-words-de.js (eine Quelle mit der Wortwiederholung
// von Stil-Heatmap und Stilmarkierungen); hier nur der synchrone Zugang.
//
// Die volle Liste braucht es hier aus zwei Gründen:
//   - Lexikalische Dichte (Ure/Halliday) = Inhaltswörter / alle Token. Jedes
//     Funktionswort, das die Liste nicht kennt, zählt als Inhaltswort und hebt
//     die Dichte systematisch an.
//   - Lieblingswörter: ab 4 Zeichen ohne Stoppwörter — sonst führt Grammatik.

const { foldSharpS } = require('./tokenize');

const { FUNCTION_WORDS_DE } = require('../../public/js/shared/function-words-de.js');

// Buchsprache → Stoppwort-Menge der Analyse (Basisliste + volle Funktionswortliste),
// gefaltet wie der Tokenizer. Unbekannte Sprache fällt auf Deutsch zurück — das ist
// auch der Default der Buch-Einstellungen. Memo, weil analyzeBook pro Scan fragt.
const _sets = new Map();
function normalizeLanguage(language) {
  return language === 'en' ? 'en' : 'de';
}
function stopwordsFor(language) {
  const lang = normalizeLanguage(language);
  let set = _sets.get(lang);
  if (!set) {
    const words = lang === 'en'
      ? [...require('../stopwords-en').STOPWORDS_EN_BASE, ...require('./function-words-en').FUNCTION_WORDS_EN]
      : [...require('../stopwords-de').STOPWORDS_DE_BASE, ...FUNCTION_WORDS_DE];
    set = new Set(words.map(w => foldSharpS(w.toLowerCase())));
    _sets.set(lang, set);
  }
  return set;
}

module.exports = { FUNCTION_WORDS_DE, normalizeLanguage, stopwordsFor };
