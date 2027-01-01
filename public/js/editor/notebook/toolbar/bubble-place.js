// Lage und Knopfreihe einer Bubble, geteilt von Bearbeiten (bubble.js) und
// Leseansicht (read-bubble.js). Ohne Alpine-`this`.

import { computePopoverPos } from '../../../popover-anchor.js';
import { visibleBand } from '../../../viewport-band.js';

// Schätzung für den ersten Frame, solange die Bubble noch `display:none` ist.
const EST_W = 260;
const EST_H = 40;

export const sameRange = (a, b) => !!a && !!b
  && a.startContainer === b.startContainer && a.startOffset === b.startOffset
  && a.endContainer === b.endContainer && a.endOffset === b.endOffset;

// Steht der Fokus (das bewegliche Ende) hinten? Programmatisch gesetzte
// Auswahl meldet `direction: 'none'` — dann vorwärts.
export function selForward(sel, range) {
  if (sel.direction) return sel.direction !== 'backward';
  return !(sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset);
}

/** @param {{rect:object, prefer:string}} anchor aus bubble-anchor.js
 *  @param {HTMLElement|null|undefined} el die Bubble
 *  @returns {{left:number, top:number, tipSide:'top'|'bottom'}} `tipSide`:
 *    Tooltip der Knöpfe auf die Seite, die der Markierung abgewandt ist. */
export function bubblePlace(anchor, el) {
  const measured = !!el?.offsetWidth;
  const { top, left } = computePopoverPos(anchor.rect,
    measured ? el.offsetWidth : EST_W, measured ? el.offsetHeight : EST_H,
    { align: 'center', prefer: anchor.prefer, band: visibleBand() });
  return { left, top, tipSide: top >= anchor.rect.bottom ? 'bottom' : 'top' };
}

// Zweiter Pass mit gemessener Breite. `x-show` blendet die Leiste erst per
// requestAnimationFrame ein: im ersten Frame misst sie noch 0, gerechnet würde
// dann mit der Schätzung, und die breitere Leiste ragte am rechten Rand hinaus.
// Darum je Frame nachfassen, bis sie messbar ist.
export function whenBubbleMeasured(getEl, isShown, place, tries = 3) {
  requestAnimationFrame(() => {
    if (!isShown()) return;
    if (!getEl()?.offsetWidth && tries > 1) { whenBubbleMeasured(getEl, isShown, place, tries - 1); return; }
    place();
  });
}

export function bubbleButtons(el) {
  return el ? Array.from(el.querySelectorAll('button')).filter((b) => b.getClientRects().length > 0) : [];
}

/** ←/→/Pos1/Ende in der Knopfreihe. Liefert, ob die Taste verbraucht ist. */
export function roveBubble(e, btns) {
  const i = btns.indexOf(document.activeElement);
  if (i < 0) return false;
  const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: btns.length - 1 }[e.key];
  if (j == null) return false;
  e.preventDefault();
  btns[(j + btns.length) % btns.length].focus();
  return true;
}
