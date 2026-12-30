// Geometrie der Sparkline-Kacheln (Zeichen-Verlauf der Buch-Übersicht,
// Entwicklung im Kapitel-Dashboard): Kurve, Fläche, Endpunkt und Hover-Spalten
// auf einer KALENDERACHSE — Lücken bleiben Lücken, statt die Kurve zu stauchen.
// Pure, Alpine-/DOM-frei. Markup: partials/tile-sparkline.html, das den viewBox
// als Literal trägt (ein gebundenes `:viewBox` landet als wirkungsloses
// `viewbox` im SVG). Gegated: tests/unit/sparkline-single-place.test.mjs.
import { isoDaysBetween } from '../utils/iso-day.js';

export const SPARK_BOX = { w: 240, h: 48, pad: 3 };

/** Farbe nach dem Vorzeichen des Zuwachses, nicht der gerundeten Prozente. */
export function trendColor(delta) {
  return delta > 0 ? 'var(--color-success)'
       : delta < 0 ? 'var(--color-err-border)'
       :             'var(--color-accent)';
}

/**
 * @param {Array<{iso:string, chars:number}>} points  aufsteigend nach Tag.
 * @returns {null|{d,area,endLeft,endTop,points}}  null unter zwei Punkten.
 *   `endLeft`/`endTop` in Prozent der Fläche. `points` = Eingabe plus
 *   `colLeft`/`colWidth` (Hover-Spalte bis zur Mitte zum Nachbarpunkt, Prozent
 *   der Breite) und `tickPct` (Lage des Punkts innerhalb seiner Spalte).
 */
export function sparklineGeometry(points) {
  if (!points || points.length < 2) return null;
  const { w, h, pad } = SPARK_BOX;
  const chars = points.map(p => p.chars);
  const min = Math.min(...chars);
  const span = Math.max(1, Math.max(...chars) - min);
  const firstIso = points[0].iso;
  const days = Math.max(1, isoDaysBetween(firstIso, points[points.length - 1].iso));
  const xy = points.map(p => [
    pad + (isoDaysBetween(firstIso, p.iso) / days) * (w - 2 * pad),
    h - pad - ((p.chars - min) / span) * (h - 2 * pad),
  ]);
  const last = xy[xy.length - 1];
  const base = (h - pad).toFixed(1);
  const d = xy.map((p, i) => (i === 0 ? 'M' : 'L') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  return {
    d,
    area: `${d} L ${last[0].toFixed(1)},${base} L ${xy[0][0].toFixed(1)},${base} Z`,
    endLeft: (last[0] / w) * 100,
    endTop: (last[1] / h) * 100,
    points: points.map((p, i) => {
      const left = i === 0 ? 0 : (xy[i - 1][0] + xy[i][0]) / 2;
      const right = i === xy.length - 1 ? w : (xy[i][0] + xy[i + 1][0]) / 2;
      return {
        ...p,
        colLeft: (left / w) * 100,
        colWidth: ((right - left) / w) * 100,
        tickPct: right > left ? ((xy[i][0] - left) / (right - left)) * 100 : 50,
      };
    }),
  };
}
