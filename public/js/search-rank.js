// Reihenfolge der Treffer, solange in einer Listensuche etwas steht: bester
// Treffer zuerst. Eine Regel für alle Karten; die Karte nennt nur ihre Felder.
//
// Gefiltert hat die Karte schon — hier wird nur geordnet, nie ausgeschlossen.
// Gleich gute Treffer behalten die Reihenfolge der hereingereichten Liste: die
// gewählte Sortierung wirkt darin weiter, und ohne Suche gilt allein sie.

import { matchKind } from './cards/palette-fuzzy.js';

const KIND_RANK = { exact: 0, word: 1, prefix: 2, inner: 3 };
const KINDS = 4;

/** Steht im Suchfeld etwas, das ordnet? */
export function isSearching(query) {
  return !!String(query ?? '').trim();
}

// Kleiner ist besser. Erst die Feldgruppe, darin: ganzes Feld, ganzes Wort,
// Wortanfang, mitten im Wort. Ein Treffer ausserhalb der Gruppen steht zuletzt.
function searchRank(query, groups) {
  for (let g = 0; g < groups.length; g++) {
    let best = KINDS;
    for (const field of groups[g]) {
      const kind = field == null || field === '' ? null : matchKind(query, String(field));
      if (kind) best = Math.min(best, KIND_RANK[kind]);
    }
    if (best < KINDS) return g * KINDS + best;
  }
  return groups.length * KINDS;
}

/** `groupsOf(item)` → Feldgruppen, die wichtigste zuerst: `[[name, kurzname], [beschreibung]]`.
 *  Ohne Suchtext kommt dieselbe Liste zurück. */
export function rankByQuery(list, query, groupsOf) {
  if (!isSearching(query) || !Array.isArray(list) || list.length < 2) return list;
  const q = String(query).trim();
  const rank = new Map(list.map(x => [x, searchRank(q, groupsOf(x))]));
  return [...list].sort((a, b) => rank.get(a) - rank.get(b));
}
