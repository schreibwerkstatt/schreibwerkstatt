// Geteilte Mechanik der Kapitel-Balken: drei Tiles der Buch-Übersicht
// (Verteilung, Lektorat-Findings, Lektoratszeit) und die Längenverteilung im
// Buchorganizer. Gegated: tests/unit/diverging-single-place.test.mjs.
// Alle zeigen dasselbe
// Layout: Track-Mitte = Median über die Kapitel, Balken wachsen nach rechts
// (über Median) oder links (darunter). Nur die Kennzahl unterscheidet sich
// (Zeichen / Befunde je 1000 Wörter / Sekunden).
//
// Balkenlänge auf LOG-Skala: |log2(Wert / Median)| relativ zum grössten
// Ausschlag. Prozent-Abweichungen sind asymmetrisch — nach unten höchstens
// −100 %, nach oben unbegrenzt —, linear gezeichnet schrumpfte ein Kapitel mit
// halber Medianlänge neben einem Ausreisser zum Stummel. Log-skaliert sind
// „halb so viel" und „doppelt so viel" gleich weit von der Mitte. Die
// Beschriftung bleibt die Prozent-Abweichung (`deltaPct`).
//
// Pure Funktionen (Alpine-/DOM-frei) → direkt unit-testbar, siehe
// tests/unit/book-overview-diverging.test.mjs.

// Halbe Track-Breite in Prozent. Cap bei 48 statt 50, damit der längste Balken
// nicht am Track-Rand klebt.
export const HALF_TRACK_PCT = 48;

// Median einer Zahlenreihe. `round` betrifft nur den geraden Fall (Mittel aus
// den beiden mittleren Werten) — Zähl-Kennzahlen wie Findings/Sekunden wollen
// eine ganze Zahl, Zeichen-Mengen dürfen die halbe behalten.
export function median(values, { round = false } = {}) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 !== 0) return sorted[mid];
  const avg = (sorted[mid - 1] + sorted[mid]) / 2;
  return round ? Math.round(avg) : avg;
}

/**
 * Zeilen um ihren Median herum als Diverging-Bar anreichern.
 *
 * @param {Array<object>} items  Zeilen in der gewünschten Reihenfolge.
 * @param {object} opts
 * @param {(item) => number} opts.valueOf     Kennzahl der Zeile.
 * @param {number} [opts.minForMedian=0]      Mindestzahl Zeilen für einen
 *   aussagekräftigen Median. Darunter `showMedian=false` und Balkenlänge 0 —
 *   bei zwei Kapiteln ist „50 % über dem Median" kein Signal, sondern Rauschen.
 * @param {boolean} [opts.roundMedian=false]  Median ganzzahlig runden.
 * @param {boolean} [opts.extremesNeedTwo=false]  Extrem-Marker (isMax/isMin)
 *   erst ab zwei Zeilen setzen. Bei Tiles mit Wertungs-Semantik (Findings,
 *   Lektoratszeit) wäre „schlechtestes Kapitel" bei genau einem Kapitel absurd.
 * @param {boolean} [opts.skipZero=false]  Zeilen mit Wert 0 aus Median,
 *   Schwelle und Extrem-Markern nehmen (leere Kapitel). Sie bleiben in der
 *   Liste, ohne Balken und ohne Prozentangabe — ein leeres Kapitel ist kein
 *   Datenpunkt der Verteilung, es zöge den Median sonst nach unten.
 * @returns {Array<object>} `items` + { median, showMedian, deltaPct,
 *   showDelta, barWidthPct, barLeftPct, isAbove, isMax, isMin }.
 *
 * Median 0 (mehr als die Hälfte der Kapitel ohne Wert): eine Abweichung in
 * Prozent von 0 gibt es nicht. Die Balken skalieren dann nach `v / max` auf der
 * rechten Seite, `deltaPct` bleibt 0 und `showDelta` false — das Tile blendet
 * die Prozent-Beschriftung aus, statt bei jedem Kapitel „+0 %" zu zeigen.
 */
export function divergingRows(items, {
  valueOf,
  minForMedian = 0,
  roundMedian = false,
  extremesNeedTwo = false,
  skipZero = false,
  half = HALF_TRACK_PCT,
} = {}) {
  const rows = items || [];
  if (rows.length === 0) return [];

  const values = rows.map(valueOf);
  const counts = values.map(v => !skipZero || v !== 0);
  const counted = values.filter((_, i) => counts[i]);
  const showMedian = counted.length > 0 && counted.length >= minForMedian;
  const med = showMedian ? median(counted, { round: roundMedian }) : 0;

  const max = counted.length ? Math.max(...counted) : 0;
  const min = counted.length ? Math.min(...counted) : 0;
  const spread = max !== min;
  const extremesOk = !extremesNeedTwo || (counted.length >= 2 && spread);

  const zeroMedian = showMedian && med === 0;
  const deltas = values.map((v, i) => (counts[i] && med > 0 ? Math.round(((v - med) / med) * 100) : 0));
  // Log-Verhältnis zum Median. Ein Wert 0 (bei Median > 0) liegt log-skaliert
  // unendlich weit links — er bekommt den grössten endlichen Ausschlag.
  const logs = values.map((v, i) => (counts[i] && med > 0 && v > 0 ? Math.log2(v / med) : 0));
  const scaleLog = Math.max(0, ...logs.map(Math.abs)) || 1;
  const logOf = (v, i) => (counts[i] && med > 0 && v <= 0 ? -scaleLog : logs[i]);
  const maxPos = Math.max(0, max);

  return rows.map((item, i) => {
    const v = values[i];
    const deltaPct = deltas[i];
    let halfPct = 0;
    if (!counts[i]) halfPct = 0;
    else if (zeroMedian) halfPct = maxPos > 0 && v > 0 ? (v / maxPos) * half : 0;
    else if (showMedian) halfPct = (Math.abs(logOf(v, i)) / scaleLog) * half;
    return {
      ...item,
      median: med,
      showMedian,
      deltaPct,
      showDelta: counts[i] && showMedian && !zeroMedian,
      barWidthPct: halfPct,
      // Seite aus dem Wert, nicht aus dem gerundeten `deltaPct`: −0,4 % rundet
      // auf −0, und `-0 >= 0` legte den Balken rechts der Mitte.
      barLeftPct: zeroMedian || v >= med ? 50 : 50 - halfPct,
      // Dasselbe für die Farbe: +0,3 % ist über dem Median, auch wenn es auf 0 rundet.
      isAbove: zeroMedian ? v > 0 : (showMedian && counts[i] && v > med),
      isMax: counts[i] && extremesOk && max > 0 && v === max,
      isMin: counts[i] && extremesOk && spread && v === min,
    };
  });
}
