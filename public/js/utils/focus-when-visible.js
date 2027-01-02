// Fokus auf ein Feld, dessen Karte gerade erst aufgeht (Partial lädt nach,
// `x-show` schaltet frei): je Frame nachsehen, nach `timeoutMs` aufgeben. `root`
// grenzt die Suche ein, `select` markiert den Inhalt gleich mit, `focus` ersetzt das
// blosse `el.focus()`.
export function focusWhenVisible(selector, timeoutMs = 2000, { root = null, select = false, focus = (el) => el.focus() } = {}) {
  const until = performance.now() + timeoutMs;
  const tryFocus = () => {
    const el = (root || document).querySelector(selector);
    if (el && el.offsetParent) { focus(el); if (select) el.select(); return; }
    if (performance.now() < until) requestAnimationFrame(tryFocus);
  };
  requestAnimationFrame(tryFocus);
}

/**
 * Merkt, ob der Fokus sich während `load` bewegt hat. Eine Leiste, die erst nach dem
 * Laden in ihr Feld springt, risse ihn sonst aus dem Text oder der Leiste, die
 * inzwischen gewählt wurde.
 * @param {() => Promise<any>} load
 * @returns {Promise<boolean>} true = Fokus hat sich bewegt
 */
export async function focusMovedDuring(load) {
  let moved = false;
  const onFocus = () => { moved = true; };
  document.addEventListener('focusin', onFocus, true);
  try {
    await load();
  } finally {
    document.removeEventListener('focusin', onFocus, true);
  }
  return moved;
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
