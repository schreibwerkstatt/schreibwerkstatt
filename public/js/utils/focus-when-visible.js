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

/**
 * Eingabefeld eines eben geöffneten Panels fokussieren. `x-show` blendet per
 * requestAnimationFrame ein: im `$nextTick` ist das Panel oft noch
 * `display:none` und nimmt keinen Fokus — getippt würde weiter in den Text, über
 * die Markierung. Darum je Frame nachfassen, bis der Fokus sitzt.
 * @param {() => (HTMLInputElement|null|undefined|false)} getInput Feld, solange
 *   das Panel offen ist; sonst falsy.
 */
export function focusPanelInput(getInput, { select = false, tries = 4 } = {}) {
  const inp = getInput();
  if (!inp) return;
  inp.focus();
  if (document.activeElement === inp) { if (select) inp.select(); return; }
  if (tries > 1 && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => focusPanelInput(getInput, { select, tries: tries - 1 }));
  }
}
