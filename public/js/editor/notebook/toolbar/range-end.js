// Markierung, die am Anfang des Folgeblocks endet (Dreifachklick in Chromium:
// Ende = `(nächster Absatz, 0)`): der Folgeblock ist darin nicht markiert.
// Konsumenten: inline-inert.js, msg-convert.js, link-bar.js. Ohne `this`.

import { findBlock } from '../../shared/dom-block.js';

const CONTENT_SEL = 'img, input, [contenteditable="false"]';

/**
 * Dieselbe Range, deren Ende vor einem leer berührten Folgeblock liegt; sonst
 * die übergebene Range selbst (nie verändert).
 * @param {Range} range
 * @param {HTMLElement} editEl
 * @returns {Range}
 */
export function trimBlockEnd(range, editEl) {
  if (range.collapsed) return range;
  const block = findBlock(range.endContainer, editEl);
  if (!block || block.contains(range.startContainer)) return range;
  const touched = document.createRange();
  touched.selectNodeContents(block);
  touched.setEnd(range.endContainer, range.endOffset);
  if (touched.toString() || touched.cloneContents().querySelector(CONTENT_SEL)) return range;
  // Hinaus bis neben den Block, in dem die Markierung beginnt, dann ans Ende
  // dessen, was davor steht (Leerraum zwischen den Blöcken zählt nicht).
  let top = block;
  while (top.parentNode !== editEl && !top.parentNode.contains(range.startContainer)) top = top.parentNode;
  let prev = top.previousSibling;
  while (prev?.nodeType === 3 && !prev.data.trim()) prev = prev.previousSibling;
  if (!prev) return range;
  while (prev.lastChild) prev = prev.lastChild;
  const out = range.cloneRange();
  if (prev.nodeType === 3) out.setEnd(prev, prev.data.length);
  else out.setEndAfter(prev);
  return out;
}
