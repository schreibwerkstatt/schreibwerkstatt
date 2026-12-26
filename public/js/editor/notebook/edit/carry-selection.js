// Notebook-Editor: Markierung der Leseansicht in den Edit-Modus mitnehmen
// (startEdit). Wer eine Stelle markiert und dann auf Bearbeiten geht, will
// genau dort weiterarbeiten.

import { captureBlockSelection, restoreBlockSelection } from '../../shared/block-caret.js';
import { revealRange } from '../../shared/text-find.js';
import { notebookReadView } from '../read-view.js';

// Text, der nur in der Leseansicht steht: Korrektur-/Ersatzvorschläge
// (book/page-view.js#buildHighlightedHtml) und gerenderte Diagramme
// (diagram/mermaid-view.js).
const VIEW_ONLY_SEL = 'ins.lektorat-ins, ins.chat-mark-ins, .mermaid-render';

function fragmentText(range) {
  const frag = range.cloneContents();
  for (const el of frag.querySelectorAll(VIEW_ONLY_SEL)) el.remove();
  return frag.textContent;
}

// Länge des Nur-Leseansicht-Texts zwischen Blockanfang und dem Punkt.
function viewOnlyLength(view, node, offset) {
  let block = node;
  while (block && block.parentNode !== view) block = block.parentNode;
  if (!block) return 0;
  const r = document.createRange();
  r.selectNodeContents(block);
  r.setEnd(node, offset);
  return r.toString().length - fragmentText(r).length;
}

// Ein Dreifachklick auf den letzten Absatz endet VOR dem nächsten Element
// ausserhalb der Leseansicht: solche Enden auf deren Rand ziehen.
function clampToView(view, sel) {
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(view) || !view.lastElementChild) return false;
  const point = (node, offset) => {
    if (node !== view && view.contains(node)) return [node, offset];
    const r = document.createRange();
    r.selectNodeContents(view);
    const atStart = node === view ? offset === 0 : r.comparePoint(node, offset) < 0;
    if (atStart) return [view.firstElementChild, 0];
    // Punkt direkt in der Ansicht: Ende des Blocks davor.
    const last = (node === view && view.childNodes[offset - 1]) || view.lastElementChild;
    return [last, last.childNodes.length];
  };
  const a = point(sel.anchorNode, sel.anchorOffset);
  const f = point(sel.focusNode, sel.focusOffset);
  sel.setBaseAndExtent(...a, ...f);
  return !sel.isCollapsed;
}

// Das erste markierte Zeichen (die Markierung selbst kann höher
// sein als der Bildschirm).
function headRange(range) {
  const r = range.cloneRange();
  const n = r.startContainer;
  if (n.nodeType === 3 && r.startOffset < n.nodeValue.length) r.setEnd(n, r.startOffset + 1);
  return r;
}

/** Markierung der Leseansicht, oder null (nichts oder nur eine Einfügemarke).
 *  Muss laufen, solange die Leseansicht sichtbar ist. */
export function captureReadSelection() {
  const view = notebookReadView();
  const sel = document.getSelection();
  if (!view || !sel?.rangeCount || sel.isCollapsed || !clampToView(view, sel)) return null;
  const range = sel.getRangeAt(0);
  const text = fragmentText(range);
  const saved = text.trim() ? captureBlockSelection(view) : null;
  if (!saved) return null;
  saved.anchor.offset -= viewOnlyLength(view, sel.anchorNode, sel.anchorOffset);
  saved.focus.offset -= viewOnlyLength(view, sel.focusNode, sel.focusOffset);
  return { saved, text, top: headRange(range).getBoundingClientRect().top };
}

/** Markierung im Editor setzen, die Stelle bleibt auf ihrer Bildschirmhöhe.
 *  false, wenn dort nicht derselbe Text steht (übernommener Entwurf). */
export function restoreReadSelection(ed, carried) {
  if (!carried) return false;
  try { ed.focus({ preventScroll: true }); } catch { ed.focus?.(); }
  const sel = document.getSelection();
  sel?.removeAllRanges();
  restoreBlockSelection(ed, carried.saved);
  if (!sel?.rangeCount || sel.getRangeAt(0).toString() !== carried.text) return false;
  const head = headRange(sel.getRangeAt(0));
  ed.scrollTop += head.getBoundingClientRect().top - carried.top;
  revealRange(head, { minMargin: 40, marginRatio: 0 });
  return true;
}
