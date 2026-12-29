// Beschriftungen der Figuren-Graphen in Bildschirm-Koordinaten (Canvas-Pixel,
// × devicePixelRatio): Schriftgrösse aus der Canvas-Höhe und die Pill hinter
// einem Label. Figurengraph (Tier-Labels) und Soziogramm (Schicht- und
// Insel-Labels) zeichnen damit dieselbe Pill.

// Pill-Labels: 10 px im kleinen Container, bis 15 px im Vollbild.
export const pillFontPx = (canvasHeightCss) => Math.max(10, Math.min(15, canvasHeightCss / 65));

// Kapitel-Kopfzeile des Figurengraphen: 11 bis 18 px.
export const headerFontPx = (canvasHeightCss) => Math.max(11, Math.min(18, canvasHeightCss / 55));

/**
 * Text mit «…» auf `maxW` kürzen. `measure(text)` liefert die Breite in der
 * Einheit von `maxW` (im Canvas: ctx.measureText). Leerer String, wenn nicht
 * einmal ein Zeichen Platz hat.
 */
export function fitLabel(text, maxW, measure) {
  if (measure(text) <= maxW) return text;
  let lo = 0, hi = text.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + '…') <= maxW) lo = mid; else hi = mid - 1;
  }
  return lo ? text.slice(0, lo).trimEnd() + '…' : '';
}

/**
 * Pill mit Text. `x` = linke Kante, `cY` = vertikale Mitte, beides in Canvas-
 * Pixeln; `fs` in CSS-Pixeln. Erwartet `ctx.font` und `textBaseline = 'middle'`
 * schon gesetzt und eine Identitäts-Transformation.
 */
export function drawPill(ctx, { text, x, cY, fs, dpr, bg, color }) {
  const padY = fs * 0.9 * dpr, h = fs * 1.6 * dpr, r = 4 * dpr;
  const w = ctx.measureText(text).width + 12 * dpr;
  ctx.fillStyle = bg;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, cY - padY, w, h, r);
  else ctx.rect(x, cY - padY, w, h);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, x + 6 * dpr, cY);
}
