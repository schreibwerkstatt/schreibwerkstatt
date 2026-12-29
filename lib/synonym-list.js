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

// Deckel für die Kandidaten im KI-Prompt: «kommen» führt 228 Treffer in 32 Bedeutungen.
const CANDIDATES_MAX = 40;

/** Thesaurus-Treffer als Wortliste für den KI-Prompt: nur einzelne Wörter (eine
 *  Wendung ersetzt kein Einzelwort), reihum aus jeder Bedeutungsgruppe, damit der
 *  Deckel keine Bedeutung ganz abschneidet — welche gemeint ist, weiss erst das Modell. */
function thesaurusCandidates(list, max = CANDIDATES_MAX) {
  const groups = new Map();
  for (const s of Array.isArray(list) ? list : []) {
    const wort = String(s?.wort || '').trim();
    if (!wort || /\s|^-|-$/.test(wort)) continue;
    const id = s.gruppe ?? 0;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push({ wort });
  }
  const rows = [...groups.values()];
  const depth = Math.max(0, ...rows.map(g => g.length));
  const mixed = [];
  for (let i = 0; i < depth; i++) for (const g of rows) if (g[i]) mixed.push(g[i]);
  return dedupeSynonyme(mixed, '').slice(0, max).map(s => s.wort);
}

module.exports = { WORT_MAX, CANDIDATES_MAX, dedupeSynonyme, swissSynonyme, thesaurusCandidates };
