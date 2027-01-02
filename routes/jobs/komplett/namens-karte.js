'use strict';
// Name → Lauf-ID (fig_N, ort_N) der konsolidierten Figuren bzw. Schauplätze. Szenen,
// Ereignisse, Orte und Songs nennen ihre Bezüge beim Klarnamen; diese Karte ist der eine Ort
// der Suchregel: erst die genaue Schreibweise, dann `nameKey`
// (ohne Gross/Klein, ß wie ss). Gebaut in ./namen.js
// (Figuren), ./phases/orte/orte-merge.js (Orte) und ./scope.js (Orte aus dem Bestand).

const { nameKey } = require('../../../public/js/shared/fold-sharp-s.js');

class NamensKarte {
  #genau = new Map();
  #lose = new Map();

  /** ID zum Namen oder null. */
  finde(name) {
    if (typeof name !== 'string' || !name) return null;
    return this.#genau.get(name) || this.#lose.get(nameKey(name)) || null;
  }

  /** Eigentlicher Name: der spätere Eintrag gewinnt. */
  setze(name, id) {
    this.#genau.set(name, id);
    this.#lose.set(nameKey(name), id);
  }

  /** Eigentlicher oder weiterer Name: ein schon eingetragener bleibt. */
  ergaenze(name, id) {
    if (!this.#genau.has(name)) this.#genau.set(name, id);
    if (!this.#lose.has(nameKey(name))) this.#lose.set(nameKey(name), id);
  }

  /** Nur für die Suche ohne Gross/Klein: zugeordnete Namen (Alias-Cluster, Namens-Rettung).
   *  Sie stehen nicht in `eintraege()`, geben also keine Namensteile für weitere Zuordnungen
   *  her. false = der Name ist schon vergeben. */
  ergaenzeVariante(name, id) {
    const k = nameKey(name);
    if (this.#lose.has(k)) return false;
    this.#lose.set(k, id);
    return true;
  }

  /** [Name, ID] in genauer Schreibweise, in Eintragsreihenfolge. */
  eintraege() { return this.#genau.entries(); }
}

/** Höchste vergebene Nummer der Lauf-IDs `<praefix>_N`; die nächste freie ist eins mehr. */
function hoechsteNummer(eintraege, praefix) {
  const re = new RegExp(`^${praefix}_(\\d+)$`);
  let max = 0;
  for (const e of (eintraege || [])) {
    const m = re.exec(e?.id || '');
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

module.exports = { NamensKarte, hoechsteNummer };
