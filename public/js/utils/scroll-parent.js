// Nächster eigene Scroll-Container eines Elements (overflow-y auto/scroll und
// tatsächlich überlaufend) — oder null, wenn das Fenster scrollt.
// Konsumenten: Seitenbaum-Tastatur (book/tree/keyboard.js), Bucheditor-
// Scrollposition über ein Neuladen (cards/book-editor/outline.js), Plot-
// Verknüpfungen beim Mitscrollen am Rand (book/plot/links.js).
export function scrollParent(el) {
  for (let cur = el?.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
    const oy = getComputedStyle(cur).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && cur.scrollHeight > cur.clientHeight) return cur;
  }
  return null;
}
