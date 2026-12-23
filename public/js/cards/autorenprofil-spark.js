// Verlaufslinie einer Kennzahl in der Autorenprofil-Tabelle (Spalte «Richtung»).
// Pur, damit sie ohne Alpine testbar ist (tests/unit/autorenprofil-spark.test.mjs).
//
// Jeder Wert steht an der x-Position SEINES Buchs: ein fehlender Messwert ist
// eine Lücke in der Linie, kein Anlass, die übrigen Punkte neu über die Breite
// zu verteilen — sonst stünde ein Knick unter dem falschen Buch.

// viewBox 48×16, 2 px Rand, Mindestspanne 10 % des Mittels.
export const SPARK = { w: 48, h: 16, pad: 2, minSpan: 0.1 };

const _finite = (v) => v != null && Number.isFinite(Number(v));

/**
 * @param {Array<number|null>} values  ein Wert je Buch, in Werk-Reihenfolge
 * @returns {string} `d` eines `<path>`; leer unter zwei Messwerten
 */
export function sparkPath(values, opts = SPARK) {
  const vals = (values || []).map(v => (_finite(v) ? Number(v) : null));
  const known = vals.filter(v => v !== null);
  if (known.length < 2) return '';
  const { w, h, pad, minSpan } = opts;
  const min = Math.min(...known), max = Math.max(...known);
  const mean = known.reduce((a, v) => a + v, 0) / known.length;
  // Mindestspanne: ein Unterschied unter minSpan des Mittels bleibt nahezu
  // flach — reines Min-Max-Skalieren bliese 0.459 → 0.4591 zum Knick auf.
  const span = Math.max(max - min, Math.abs(mean) * minSpan) || 1;
  const mid = (min + max) / 2;
  const step = vals.length > 1 ? (w - 2 * pad) / (vals.length - 1) : 0;
  const parts = [];
  let open = false;
  vals.forEach((v, i) => {
    if (v === null) { open = false; return; }
    const x = (pad + i * step).toFixed(1);
    const y = (h / 2 - ((v - mid) / span) * (h - 2 * pad)).toFixed(1);
    parts.push(`${open ? 'L' : 'M'}${x},${y}`);
    open = true;
  });
  // Ein einzelner Punkt zwischen zwei Lücken: Teilstück der Länge 0 — mit
  // runder Linienkappe als Punkt sichtbar.
  return parts.join(' ').replace(/M([\d.]+),([\d.]+)(?= M|$)/g, 'M$1,$2 l0,0');
}
