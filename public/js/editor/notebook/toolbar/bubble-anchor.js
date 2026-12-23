// Bubble-Toolbar: an welchem Rechteck sie hängt und auf welcher Seite. Rein,
// ohne DOM — die Rechtecke kommen aus `range.getClientRects()`, das Band aus
// popover-anchor.js#viewportBand. Konsument: toolbar/bubble.js.
//
//   • Nur Rechtecke im sichtbaren Band zählen. Liegt nichts davon im Band,
//     gibt es keine Bubble (null) — sie parkte sonst am Bandrand, losgelöst von
//     einer Markierung, die man nicht sieht.
//   • Eine Zeile: über der Zeile (wie bisher).
//   • Mehrere Zeilen: am Ende, an dem der Fokus steht — vorwärts unter der
//     letzten Zeile, rückwärts über der ersten. Das Rechteck der GANZEN
//     Markierung war so breit wie der Absatz, die Bubble stand mittig über Text,
//     der vielleicht gar nicht markiert war, und verdeckte die Zeilen darüber.
//   • Touch: immer unter der Markierung — über ihr steht das Systemmenü
//     (Kopieren/Einsetzen) von iOS und Android.
//
// `getClientRects()` liefert neben den Text-Rechtecken die Box jedes ganz
// markierten Elements (volle Breite, mehrere Zeilen hoch). Darum bestimmt die
// Zeile ihre Höhe aus der Kante, an der sie liegt: die letzte Zeile reicht von
// der tiefsten Oberkante bis zur tiefsten Unterkante, die erste umgekehrt.

// Unterschied in px, bis zu dem zwei Kanten als dieselbe Zeile gelten.
const LINE_TOL = 2;

function lineAt(rects, edge) {
  if (edge === 'last') {
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const line = rects.filter((r) => r.bottom >= bottom - LINE_TOL);
    return { line, top: Math.max(...line.map((r) => r.top)), bottom };
  }
  const top = Math.min(...rects.map((r) => r.top));
  const line = rects.filter((r) => r.top <= top + LINE_TOL);
  return { line, top, bottom: Math.min(...line.map((r) => r.bottom)) };
}

function box(line, top, bottom) {
  const left = Math.min(...line.map((r) => r.left));
  const right = Math.max(...line.map((r) => r.right));
  return { left, right, top, bottom, width: right - left, height: bottom - top };
}

/**
 * @param {Array<{left:number,right:number,top:number,bottom:number,width:number,height:number}>} rects
 * @param {{top:number,height:number}} band Sichtbares Band (visualViewport).
 * @param {{forward?:boolean, touch?:boolean}} [opts] `forward`: Fokus am Ende
 *   der Markierung. `touch`: letzte Eingabe war ein Finger.
 * @returns {{rect:object, prefer:'above'|'below'}|null}
 */
export function bubbleAnchor(rects, band, { forward = true, touch = false } = {}) {
  const bandBottom = band.top + band.height;
  const visible = (rects || []).filter((r) => r
    && (r.width > 0 || r.height > 0)
    && r.bottom > band.top && r.top < bandBottom);
  if (!visible.length) return null;
  const first = lineAt(visible, 'first');
  const last = lineAt(visible, 'last');
  const multiLine = last.top >= first.bottom - LINE_TOL;
  if (!multiLine) {
    return { rect: box(visible, first.top, last.bottom), prefer: touch ? 'below' : 'above' };
  }
  if (touch || forward) return { rect: box(last.line, last.top, last.bottom), prefer: 'below' };
  return { rect: box(first.line, first.top, first.bottom), prefer: 'above' };
}
