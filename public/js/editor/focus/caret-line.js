// Caret-Zeile vermessen und Caret setzen — Helfer des Standalone-Mounts
// (standalone.js) für `replaceContent`, `revealCaret` und `insertHr`.

import { getCaretRect } from './typewriter.js';

// Oberkante der Caret-Zeile (Client-Koordinaten); leerer Absatz ohne Text-
// Rect → Oberkante seines Blocks.
export function caretTop(container) {
  const r = getCaretRect(container);
  if (r) return r.top;
  const anchor = document.getSelection()?.anchorNode;
  const el = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
  return el && container.contains(el) ? el.getBoundingClientRect().top : null;
}

// Rect der Caret-Zeile für `revealCaret`; leerer Absatz ohne Text-Rect (der
// Schreib-Slot am Seitenende) → Rect des Elements, in dem der Caret steht. Steht
// er direkt im Container, zählt das Kind an seinem Offset — nie der Container
// selbst, dessen Mitte keine Schreibzeile ist.
export function caretLineRect(container) {
  const r = getCaretRect(container);
  if (r) return r;
  const sel = document.getSelection();
  const anchor = sel?.anchorNode;
  if (!anchor || !container.contains(anchor)) return null;
  let el = anchor.nodeType === 1 ? anchor : anchor.parentElement;
  if (el === container) el = container.children[Math.min(sel.anchorOffset, container.children.length - 1)] || null;
  return el ? el.getBoundingClientRect() : null;
}

export function caretToStart(el) {
  if (!el) return;
  const range = document.createRange();
  range.setStart(el, 0);
  range.collapse(true);
  const sel = document.getSelection();
  if (sel) { sel.removeAllRanges(); sel.addRange(range); }
}
