// Sichtbarer Bereich für schwebende Elemente (Popover, Menüs, Tooltips), in
// Client-Koordinaten (dieselbe Ebene wie `getBoundingClientRect` und
// `position: fixed`). Import-frei: das OTA-Editor-Bundle der nativen Clients
// zieht das Modul über popup-position.js und word-popover/position.js mit.
//
// Rechts zählt die Box von <html>, nicht `innerWidth`: layout/base.css
// reserviert mit `scrollbar-gutter: stable` einen Streifen, in dem nichts
// gezeichnet wird. `innerWidth` zählt ihn immer mit, `visualViewport.width` und
// `clientWidth` solange die Seite nicht scrollt.
// Gate: tests/unit/viewport-band-single-place.test.mjs.

/** Breite, auf der wirklich gezeichnet wird (Layout-Viewport). */
export function layoutWidth() {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  const w = root?.getBoundingClientRect?.()?.width || 0;
  return w > 0 ? Math.min(window.innerWidth, w) : window.innerWidth;
}

/** Sichtbares Band. Auf Mobile ist das der `visualViewport`: die
 *  Bildschirmtastatur schrumpft und verschiebt ihn, `innerHeight` bleibt gleich —
 *  danach gerechnet landete ein Popover hinter der Tastatur.
 *  @returns {{top:number,left:number,width:number,height:number}} */
export function visibleBand() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return { top: 0, left: 0, width: layoutWidth(), height: window.innerHeight };
  return {
    top: vv.offsetTop,
    left: vv.offsetLeft,
    width: Math.min(vv.width, layoutWidth() - vv.offsetLeft),
    height: vv.height,
  };
}
