// Wann steht eine Markierung? Gemeinsamer Ablauf der beiden Bubbles des
// Notebook-Editors: Bearbeiten (cards/editor-toolbar-card.js) und Leseansicht
// (read-bubble.js). Ohne Alpine-`this`.
//
//   • Solange die Maus zieht, Shift+Pfeil markiert oder Text gezogen wird, ist
//     die Geste `busy` — die Bubble bleibt aus (beim Ziehen finge sie den Drop ab).
//   • `touch`: letzte Eingabe war ein Finger — die Bubble geht dann unter die
//     Markierung, weil darüber das Systemmenü steht.

// Tasten, mit denen Shift eine Markierung zieht.
const SELECT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

/**
 * @param {object} deps
 * @param {(target: EventTarget|null) => boolean} deps.pointerIn  Zieht die Maus ab hier eine Markierung?
 * @param {(target: EventTarget|null) => boolean} deps.keyIn      Markiert Shift+Pfeil von hier aus?
 * @param {() => void} deps.onBusy  Geste beginnt (Maus, Ziehen): ausblenden.
 * @param {() => void} deps.onIdle  Geste vorbei: neu rechnen.
 * @param {AbortSignal} deps.signal
 * @returns {{ readonly busy: boolean, readonly touch: boolean }}
 */
export function watchSelectGesture({ pointerIn, keyIn, onBusy, onIdle, signal }) {
  let pointer = false;
  let keys = false;
  let dragging = false;
  let touch = false;

  document.addEventListener('pointerdown', (e) => {
    touch = e.pointerType === 'touch';
    dragging = false;
    if (e.button !== 0 || !pointerIn(e.target)) return;
    pointer = true;
    onBusy();
  }, { signal });
  const pointerEnd = () => {
    if (!pointer) return;
    pointer = false;
    onIdle();
  };
  document.addEventListener('pointerup', pointerEnd, { signal });
  document.addEventListener('pointercancel', pointerEnd, { signal });

  document.addEventListener('keydown', (e) => {
    if (e.shiftKey && SELECT_KEYS.has(e.key) && keyIn(e.target)) keys = true;
  }, { signal });
  const keysEnd = () => {
    if (!keys) return;
    keys = false;
    onIdle();
  };
  document.addEventListener('keyup', (e) => { if (e.key === 'Shift') keysEnd(); }, { signal });
  // Losgelassen ausserhalb des Fensters: kein pointerup/keyup mehr.
  window.addEventListener('blur', () => { pointerEnd(); keysEnd(); }, { signal });

  document.addEventListener('dragstart', () => { dragging = true; onBusy(); }, { signal });
  const dragEnd = () => {
    if (!dragging) return;
    dragging = false;
    onIdle();
  };
  // `drop` zusätzlich, weil `dragend` ausbleibt, wenn der Quellknoten beim
  // Verschieben aus dem DOM fällt.
  document.addEventListener('dragend', dragEnd, { capture: true, signal });
  document.addEventListener('drop', dragEnd, { capture: true, signal });

  return {
    get busy() { return pointer || keys || dragging; },
    get touch() { return touch; },
  };
}
