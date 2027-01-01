import { EVT } from './events.js';

// Spaltengriff (ARIA «Window Splitter»): Ziehen, Pfeiltasten, Home/End,
// Doppelklick setzt zurück. Geteilt von Seitenbaum (app-chrome.js), der Leiste
// eines `.aside-split` und der Grenze zwischen zwei Leisten übereinander (beide
// aside-resize.js) — sie unterscheiden sich nur in Messung, Speicherort und
// Richtung.
//
//   bindColumnResize(handle, {
//     min, max,            Grenzen in px (aria-valuemin/-max, Home/End)
//     measure(),           gerenderte Spaltenbreite in px
//     apply(w),            Breite setzen (der Aufrufer klemmt und schreibt zurück)
//     persist(),           nach Drag-Ende bzw. Tastendruck
//     reset(),             Doppelklick
//     grow,                +1: Ziehen nach rechts verbreitert (Spalte links
//                          vom Griff), -1: Ziehen nach links (Spalte rechts)
//     axis,                'x' (Breite) oder 'y' (Höhe, Pfeile ↑/↓)
//     scale(),             Einheiten je px, falls min/max nicht px sind
//     steps,               Pfeil-Schritt [einfach, mit Shift]
//     collapse(),          Enter klappt die Spalte ein (optional)
//   })
//
// Pfeiltasten bewegen den Griff, nicht den Wert: auf einer rechten Spalte
// verbreitert «←». Während des Ziehens trägt <body> `.col-resizing`
// (twocolumn.css: Cursor, keine Textauswahl, Iframes ohne Pointer).
//
// Optik: `.col-resize-handle` (components/col-resize.css). Der Aufrufer setzt
// `aria-label` und `data-tip` (`colResize.tip`); der Tooltip steht auf Höhe des
// Zeigers, weil der Griff höher als das Fenster sein kann.
export function bindColumnResize(handle, { min, max, measure, apply, persist, reset, collapse = null, grow = 1, axis = 'x', scale = () => 1, steps = [8, 32] }) {
  const vertical = axis === 'y';
  const pos = (e) => (vertical ? e.clientY : e.clientX);
  const [BACK, FORTH] = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const dragClasses = vertical ? ['col-resizing', 'col-resizing--y'] : ['col-resizing'];
  handle.classList.add('col-resize-handle');
  if (vertical) handle.classList.add('col-resize-handle--y');
  handle.dataset.tipAt = 'pointer';
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', vertical ? 'horizontal' : 'vertical');
  handle.setAttribute('aria-valuemin', String(min));
  handle.setAttribute('aria-valuemax', String(max));
  handle.tabIndex = 0;

  const syncAria = () => handle.setAttribute('aria-valuenow', String(measure()));
  const set = (w) => { apply(w); syncAria(); };

  let dragging = false;
  let start = 0;
  let startW = 0;
  let tip = null; // Tooltip-Text, während des Ziehens abgenommen

  const onMove = (e) => {
    if (!dragging) return;
    set(startW + grow * (pos(e) - start) * scale());
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    if (tip !== null) handle.dataset.tip = tip;
    handle.classList.remove('dragging');
    document.body.classList.remove(...dragClasses);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    persist();
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || dragging) return;
    e.preventDefault();
    dragging = true;
    start = pos(e);
    startW = measure();
    tip = handle.dataset.tip ?? null;
    delete handle.dataset.tip;
    window.dispatchEvent(new CustomEvent(EVT.TOOLTIP_HIDE));
    handle.classList.add('dragging');
    document.body.classList.add(...dragClasses);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp); // vom System abgebrochen: die Breite bis hierher gilt
  });

  handle.addEventListener('keydown', (e) => {
    let target;
    if (e.key === 'Enter' && !e.isComposing && collapse) { e.preventDefault(); if (!e.repeat) collapse(); return; }
    if (e.key === BACK || e.key === FORTH) {
      const step = steps[e.shiftKey ? 1 : 0] * (e.key === FORTH ? 1 : -1);
      target = measure() + grow * step;
    } else if (e.key === 'Home') target = min;
    else if (e.key === 'End') target = max;
    else return;
    e.preventDefault();
    set(target);
    persist();
  });

  handle.addEventListener('dblclick', () => { reset(); syncAria(); });
  // Fensterbreite ändert die vw-Deckel und damit die gerenderte Breite.
  window.addEventListener('resize', syncAria);
  syncAria();
  return { syncAria };
}
