'use strict';
// Name → Lauf-ID (fig_N, ort_N) der konsolidierten Figuren bzw. Schauplätze. Szenen,
// Ereignisse, Orte und Songs nennen ihre Bezüge beim Klarnamen; diese Karte ist der eine Ort
// der Suchregel: erst die genaue Schreibweise, dann ohne Gross/Klein. Gebaut in ./namen.js
// (Figuren), ./phases/orte/orte-merge.js (Orte) und ./scope.js (Orte aus dem Bestand).

class NamensKarte {
  #genau = new Map();
  #klein = new Map();

  /** ID zum Namen oder null. */
  finde(name) {
    if (typeof name !== 'string' || !name) return null;
    return this.#genau.get(name) || this.#klein.get(name.toLowerCase()) || null;
  }

  /** Eigentlicher Name: der spätere Eintrag gewinnt. */
  setze(name, id) {
    this.#genau.set(name, id);
    this.#klein.set(name.toLowerCase(), id);
  }

  /** Eigentlicher oder weiterer Name: ein schon eingetragener bleibt. */
  ergaenze(name, id) {
    if (!this.#genau.has(name)) this.#genau.set(name, id);
    if (!this.#klein.has(name.toLowerCase())) this.#klein.set(name.toLowerCase(), id);
  }

  /** Nur für die Suche ohne Gross/Klein: zugeordnete Namen (Alias-Cluster, Namens-Rettung).
   *  Sie stehen nicht in `eintraege()`, geben also keine Namensteile für weitere Zuordnungen
   *  her. false = der Name ist schon vergeben. */
  ergaenzeVariante(name, id) {
    const k = name.toLowerCase();
    if (this.#klein.has(k)) return false;
    this.#klein.set(k, id);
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
