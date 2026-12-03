// DOM-Punkt unter Bildschirmkoordinaten (Klick → Textknoten + Offset). Zwei
// Browser-APIs: Standard (`caretPositionFromPoint`, Firefox kennt nur diese)
// zuerst, WebKit-Legacy (`caretRangeFromPoint`, Safari vor 17.4) als Rückfall.
// Wer nur eine der beiden fragt, verliert einen Browser still: ohne Treffer
// greift beim Aufrufer der Rückfall (Bucheditor: Caret am Blockanfang).
//
// Konsumenten: Bucheditor (cards/book-editor/activation.js#_placeCaret),
// Kommentar-Klick in Owner-Leiste und Share-Reader (editor/comment-rail-core.js,
// share-reader.js), Klick-springt-dorthin beim Vorlesen (share-reader/tts.js,
// editor/notebook/tts-proof.js), Wort unter dem Zeiger
// (editor/utils.js#rangeForWordAtClientPoint). Der Focus-Editor hat eine eigene
// Kopie (editor/focus/dom-blocks.js#caretRangeAtPoint): stabilisiertes Modul.

/** @returns {{ node: Node, offset: number } | null} */
export function caretPointAt(x, y) {
  if (typeof document === 'undefined') return null;
  try {
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p?.offsetNode) return { node: p.offsetNode, offset: p.offset };
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) return { node: r.startContainer, offset: r.startOffset };
    }
  } catch { /* Punkt ausserhalb, Shadow-DOM o.ä. */ }
  return null;
}

/** Collapsed Range am Punkt oder null. */
export function caretRangeAt(x, y) {
  const p = caretPointAt(x, y);
  if (!p) return null;
  try {
    const r = document.createRange();
    r.setStart(p.node, p.offset);
    r.collapse(true);
    return r;
  } catch {
    return null;
  }
}
