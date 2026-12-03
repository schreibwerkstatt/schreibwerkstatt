// Geteilte Auswahlregel der Top-Listen der Buch-Uebersicht (Figuren, Orte,
// Songs) und der Spaltenauswahl der Praesenz-Matrizen.
//
// Alle vier zeigen dieselbe Frage: „welche N Eintraege durchziehen das Buch?"
// Sie lag viermal im Code, und einmal (Songs) fehlte die entscheidende Stufe —
// eine stille Abweichung, die niemandem auffiel, weil jede Kopie fuer sich
// plausibel aussah.
//
// Pure Funktion (Alpine-/DOM-frei) → direkt unit-testbar, siehe
// tests/unit/book-overview-ranking.test.mjs.

/**
 * Nach Kennzahl absteigend sortieren und die aussagekraeftigsten Eintraege
 * waehlen: alle mit mindestens einer Fundstelle, die meistgenannten zuerst.
 *
 * Die absteigende Sortierung stellt wiederkehrende Eintraege von selbst vor
 * die Einmal-Treffer — die stammen meist alle aus einem einzigen Kapitel und
 * fuellen nur die Plaetze dahinter auf. Hat KEIN Eintrag eine Fundstelle
 * („noch nichts ausgezaehlt": keine Szenen indiziert, Kapitel-Haeufigkeiten
 * leer), kommt die Liste ohne Zahlen — besser als gar keine.
 *
 * @param {Array<object>} items
 * @param {object} opts
 * @param {(item) => number} opts.valueOf  Kennzahl des Eintrags.
 * @param {number} [opts.limit=6]          Maximale Listenlaenge.
 * @returns {Array<object>} Teilmenge von `items`, absteigend sortiert.
 */
export function rankPreferRecurring(items, { valueOf, limit = 6 } = {}) {
  const ranked = [...(items || [])].sort((a, b) => valueOf(b) - valueOf(a));
  const withHits = ranked.filter(i => valueOf(i) > 0);
  return (withHits.length ? withHits : ranked).slice(0, limit);
}
