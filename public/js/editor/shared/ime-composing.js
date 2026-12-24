// Läuft gerade eine IME-Komposition (Japanisch/Chinesisch, Android-Gboard,
// Akzent-Tasten unter macOS)? Ein DOM-Austausch mitten in der Komposition
// bricht sie ab — der Browser verliert die Zeichenwahl, auf Android landen
// Silben doppelt. Der Remote-Pull und der Autosave-Merge (Notebook + Fokus,
// notebook/edit/conflict.js, notebook/edit/autosave.js) warten darum bis zu
// ihrem Ende.
//
// Dokumentweit erfasst (Capture), weil der Editor-Container zwischen Notebook
// und Fokusmodus wechselt. Framework-frei.

let _composing = false;
let _installed = false;
const _waiting = new Map();

function _install() {
  if (_installed || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  _installed = true;
  document.addEventListener('compositionstart', () => { _composing = true; }, true);
  document.addEventListener('compositionend', () => {
    _composing = false;
    const fns = [..._waiting.values()];
    _waiting.clear();
    // Nach dem Abschluss der Komposition, nicht mittendrin: der Browser setzt
    // den bestätigten Text erst nach `compositionend` endgültig.
    setTimeout(() => { for (const fn of fns) { try { fn(); } catch (e) { console.warn('[ime-composing]', e); } } }, 0);
  }, true);
}

_install();

export function isImeComposing() {
  _install();
  return _composing;
}

// `fn` nach dem Ende der laufenden Komposition ausführen; ein späterer Aufruf
// mit demselben `key` ersetzt einen wartenden.
export function afterImeComposition(key, fn) {
  _install();
  if (!_composing) { fn(); return; }
  _waiting.set(key, fn);
}
