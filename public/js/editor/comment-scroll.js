// Sprung zu einer Textstelle im Bucheditor-Stream. Der Stream rendert Abschnitte
// erst nahe am Bild (`content-visibility: auto`, book-editor-render.css): bis
// dahin zählt eine geschätzte Höhe, und beim Hinscrollen verschiebt jeder neu
// gerenderte Abschnitt das Ziel um Tausende Pixel. Darum nach dem ersten Scroll
// nachmessen, bis die Stelle ruhig steht.
//
// Gescrollt wird der nächste scrollende Vorfahre — im Vollbild ist das die
// Karte, sonst das Fenster.

function scrollerOf(el) {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}

let _seq = 0;

/**
 * @param {Range} range   Ziel; abgehängt oder ohne Höhe → nichts
 * @param {number} offset Abstand unter der Oberkante des Scroll-Bereichs
 */
export function scrollRangeSettled(range, offset) {
  const seq = ++_seq;
  const host = range?.startContainer?.parentElement;
  if (!host) return;
  const scroller = scrollerOf(host);
  const gap = () => {
    const r = range.getBoundingClientRect();
    if (!r || !r.height) return null;
    return r.top - (scroller ? Math.max(0, scroller.getBoundingClientRect().top) : 0) - offset;
  };
  const by = (d, behavior) => (scroller || window).scrollBy({ top: d, behavior });
  const first = gap();
  if (first == null) return;

  // Der User scrollt selbst weiter: nicht zurückziehen.
  const stop = new AbortController();
  for (const type of ['wheel', 'touchmove', 'keydown']) {
    window.addEventListener(type, () => stop.abort(), { signal: stop.signal, passive: true, capture: true });
  }
  const height = scroller ? scroller.clientHeight : window.innerHeight;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // Weite Sprünge ohne Animation: sie führe durch lauter ungerenderten Text.
  const smooth = !reduce && Math.abs(first) < 2 * height;
  by(first, smooth ? 'smooth' : 'instant');

  let last = null;
  let still = 0;
  let left = smooth ? 120 : 60;
  const step = () => {
    if (seq !== _seq || stop.signal.aborted) { stop.abort(); return; }
    const d = gap();
    if (d == null || left-- <= 0) { stop.abort(); return; }
    // Ruhig = dieselbe Lage über drei Frames (Animation fertig, nichts rendert).
    still = last != null && Math.abs(d - last) < 1 ? still + 1 : 0;
    last = d;
    if (still >= 3) {
      if (Math.abs(d) <= 2) { stop.abort(); return; }
      const before = scroller ? scroller.scrollTop : window.scrollY;
      by(d, 'instant');
      // Am Ende des Dokuments geht es nicht weiter.
      if (Math.abs((scroller ? scroller.scrollTop : window.scrollY) - before) < 1) { stop.abort(); return; }
      still = 0;
      last = null;
    } else if (!smooth && Math.abs(d) > height) {
      by(d, 'instant');
      last = null;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
