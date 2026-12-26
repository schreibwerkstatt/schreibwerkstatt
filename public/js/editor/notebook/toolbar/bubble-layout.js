// Bubble-Toolbar: wo der Text wirklich zu sehen ist und wann er sich ohne Scroll
// verschiebt. Konsument: toolbar/bubble.js. Ohne Alpine-`this`.

/**
 * Sichtbares Band, beschnitten auf jeden Scroll-/Clip-Container um das
 * Schreibfeld. Das Papier scrollt selbst: eine Markierung, die oben hinaus-
 * gescrollt ist, liegt noch im Fenster — aber hinter Titel und Seiten-Toolbar.
 * @param {HTMLElement} editEl
 * @param {{top:number,height:number}} band visibleBand()
 * @returns {{top:number,height:number}|null} null, wenn nichts übrig bleibt.
 */
export function clipBand(editEl, band) {
  let top = band.top;
  let bottom = band.top + band.height;
  for (let cur = editEl; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
    if (getComputedStyle(cur).overflowY === 'visible') continue;
    const r = cur.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return bottom > top ? { top, height: bottom - top } : null;
}

/**
 * Meldet Layoutwechsel, die weder Scroll noch `visualViewport` auslösen: eine
 * Leiste öffnet daneben, eine Hinweiszeile erscheint über dem Text. Beobachtet
 * werden das Schreibfeld und alle Vorfahren — schiebt etwas den Text weg, ändert
 * mindestens einer davon seine Grösse.
 * @returns {() => void} Abmelden.
 */
export function watchBubbleLayout(editEl, onChange) {
  if (!editEl || typeof ResizeObserver !== 'function') return () => {};
  const ro = new ResizeObserver(() => onChange());
  for (let cur = editEl; cur; cur = cur.parentElement) ro.observe(cur);
  return () => ro.disconnect();
}
