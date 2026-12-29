// Fokus auf ein Feld, dessen Karte gerade erst aufgeht (Partial lädt nach,
// `x-show` schaltet frei): je Frame nachsehen, nach `timeoutMs` aufgeben.
export function focusWhenVisible(selector, timeoutMs = 2000) {
  const until = performance.now() + timeoutMs;
  const tryFocus = () => {
    const el = document.querySelector(selector);
    if (el && el.offsetParent) { el.focus(); return; }
    if (performance.now() < until) requestAnimationFrame(tryFocus);
  };
  requestAnimationFrame(tryFocus);
}
