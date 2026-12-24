// Popup-Position an einem Anker im Editor (Synonym-Picker, Figuren-Lookup) und
// die Reflow-Listener dazu. Importiert nur das import-freie viewport-band.js: der
// Synonym-Controller im OTA-Editor-Bundle der nativen Clients zieht das Modul,
// die SPA über editor/utils.js.
//
// Bezugsrahmen ist das sichtbare Band (`visualViewport`), nicht
// `window.innerHeight`: die Mobile-Tastatur schrumpft und verschiebt den
// visualViewport, innerHeight bleibt gleich — danach gerechnet landete das Popup
// hinter der Tastatur. Koordinaten sind die des Layout-Viewports (wie
// getBoundingClientRect und position: fixed); das Band liegt darin bei
// (offsetLeft, offsetTop).

import { visibleBand } from '../../viewport-band.js';

/** Höhe, die das Popup ohne Deckel hätte. Ein gedeckeltes Popup misst sonst nur
 *  seine max-height und bliebe klein, wenn der Inhalt nachlädt. `scrollEl` ist
 *  der Teil, der intern scrollt. */
function naturalHeight(popupEl, scrollEl) {
  if (!popupEl) return 0;
  if (!scrollEl) return popupEl.scrollHeight || popupEl.offsetHeight;
  return popupEl.offsetHeight + (scrollEl.scrollHeight - scrollEl.clientHeight);
}

/** Pure Rechnung: Popup der Grösse `size` ({ w, h }) unter oder über `rect`,
 *  innerhalb von `band`. Unten, wenn es dort ganz passt; sonst oben, wenn es
 *  dort passt; sonst auf der grösseren Seite. `maxHeight` = Platz auf der
 *  gewählten Seite (Popup scrollt intern statt aus dem Band zu ragen). */
export function popupPositionInBand(rect, size, band, { gap = 4, padding = 8 } = {}) {
  const bandBottom = band.top + band.height;
  const bandRight = band.left + band.width;
  const below = bandBottom - padding - (rect.bottom + gap);
  const above = (rect.top - gap) - (band.top + padding);
  const placeBelow = below >= size.h || (above < size.h && below >= above);
  const maxHeight = Math.max(0, Math.floor(placeBelow ? below : above));
  const h = Math.min(size.h, maxHeight);
  const x = Math.round(Math.max(band.left + padding, Math.min(rect.left, bandRight - size.w - padding)));
  const y = Math.round(placeBelow ? rect.bottom + gap : Math.max(band.top + padding, rect.top - gap - h));
  return { x, y, placeBelow, maxHeight };
}

/** Position relativ zu einem Anker-Rect (oder Punkt-Rect mit width/height 0).
 *  `popupEl` darf null sein — dann gelten `fallback*`-Masse. Liefert
 *  `{ x, y, placeBelow, maxHeight }` in ganzen Pixeln. `scrollEl` = intern
 *  scrollender Teil, `heightCap` = Obergrenze der Popup-Höhe. */
export function positionPopupNearRect(rect, popupEl, opts = {}) {
  const { gap = 4, padding = 8, fallbackWidth = 280, fallbackHeight = 200, scrollEl = null, heightCap = Infinity } = opts;
  const size = {
    w: popupEl?.offsetWidth || fallbackWidth,
    h: Math.min(naturalHeight(popupEl, scrollEl) || fallbackHeight, heightCap),
  };
  const pos = popupPositionInBand(rect, size, visibleBand(), { gap, padding });
  return { ...pos, maxHeight: Math.min(pos.maxHeight, heightCap) };
}

/** Hängt scroll (capture, auch innere Container), resize und die
 *  visualViewport-Ereignisse (Tastatur auf/zu, Pinch) an und gibt eine
 *  Teardown-Fn zurück. */
export function attachReflow(handler) {
  const ctrl = new AbortController();
  const { signal } = ctrl;
  window.addEventListener('scroll', handler, { capture: true, signal });
  window.addEventListener('resize', handler, { signal });
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener('resize', handler, { signal });
    vv.addEventListener('scroll', handler, { signal });
  }
  return () => ctrl.abort();
}
