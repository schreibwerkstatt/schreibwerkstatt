'use strict';
// Vorschlagslisten der Synonymsuche, serverseitig: Doppel entfernen und Schweizer
// Schreibung. Ein Ort für beide Quellen — KI-Job (routes/jobs/synonyme.js) und
// OpenThesaurus-Proxy (routes/proxies.js); sonst stünde im selben Picker «gross»
// neben «groß».

const { swissSpelling } = require('./swiss-spelling');

// Deckel für das gesuchte Wort (Mac-Client: EditorBridge maxWordLength). Ein
// längeres «Wort» ist kein Einzelwort, sondern ein Defekt beim Aufrufer.
const WORT_MAX = 120;

/** Ohne das gesuchte Wort selbst, ohne Doppel (Gross-/Kleinschreibung egal).
 *  Weitere Felder eines Eintrags (`gruppe`) bleiben erhalten. */
function dedupeSynonyme(list, wort) {
  const normWort = String(wort || '').trim().toLowerCase();
  const seen = new Set();
  return list.filter(s => {
    const key = s.wort.toLowerCase();
    if (key === normWort || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Wort und Hinweis auf ss, danach Doppel weg — nach der Umschreibung können
 *  zwei Vorschläge zusammenfallen oder einer dem Suchwort gleichen. */
function swissSynonyme(list, wort) {
  return dedupeSynonyme(list.map(s => ({
    ...s,
    wort: swissSpelling(s.wort),
    hinweis: swissSpelling(s.hinweis || ''),
  })), swissSpelling(String(wort || '')));
}

module.exports = { WORT_MAX, dedupeSynonyme, swissSynonyme };
