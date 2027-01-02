import { EVT } from './events.js';
import { setLayoutPref, showLayoutPref } from './app/layout-prefs.js';

// Spaltengriff (ARIA «Window Splitter»): Ziehen, Pfeiltasten, Home/End,
// Doppelklick setzt zurück. Geteilt von Seitenbaum (app/sidebar.js), der Leiste
// eines `.aside-split` und der Grenze zwischen zwei Leisten übereinander (beide
// aside-resize.js) — sie unterscheiden sich nur in Messung, Speicherort und
// Richtung.
//
//   bindColumnResize(handle, {
//     min, max,            Grenzen in px (aria-valuemin/-max, Home/End)
//     measure(),           gerenderte Spaltenbreite in px
//     apply(w),            Breite zeigen, je Zeigerbewegung (der Aufrufer klemmt);
//                          nur schreiben, nie messen — siehe `liveColumn`
//     persist(),           nach Drag-Ende bzw. Tastendruck: übernehmen und speichern
//     cancel(),            Esc während des Ziehens: Vorschau verwerfen, nichts speichern
//     reset(),             Doppelklick, Entf/Rücktaste
//     grow,                +1: Ziehen nach rechts verbreitert (Spalte links
//                          vom Griff), -1: Ziehen nach links (Spalte rechts)
//     axis,                'x' (Breite) oder 'y' (Höhe, Pfeile ↑/↓)
//     scale(),             Einheiten je px, falls min/max nicht px sind (einmal je Ziehen)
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

// Vorschau während des Ziehens: `--col-live` (components/col-resize.css, nicht
// vererbt) direkt an den Elementen, deren Spur sich ändert. Why: eine vererbte
// Variable auf <html> lässt den Browser bei jeder Bewegung die Stile der ganzen
// Seite neu rechnen (gemessen ~17 ms, ein volles Bild). Erst `persist` schreibt
// den Wert dorthin, einmal.
export function liveColumn(targets) {
  let els = null;
  return {
    set(value) {
      els ||= [...targets()];
      for (const el of els) el.style.setProperty('--col-live', value);
    },
    // Ohne Bewegung (blosser Klick auf den Griff) gibt es nichts zu übernehmen.
    get active() { return !!els; },
    clear() {
      for (const el of els || []) el.style.removeProperty('--col-live');
      els = null;
    },
  };
}

/**
 * Gespeicherte Spaltenbreite für `bindColumnResize`: `{ min, max, measure, apply, persist,
 * cancel, reset }`. Während des Ziehens steht die Breite nur an `targets` (`liveColumn`), danach geht
 * die gerenderte über `setLayoutPref` nach <html>, in den Browser und ans Konto: über einen vw-Deckel im
 * CSS hinaus gezogen gilt der Deckel. Stellt den gespeicherten Wert gleich her; er bleibt
 * stehen, auch wenn das Fenster gerade schmaler ist, beim Verbreitern kehrt er zurück.
 * Grenzen: Tokens `minVar`/`maxVar` (tokens/spacing.css).
 */
export function storedColumnWidth({ field, minVar, maxVar, targets, measure }) {
  const root = document.documentElement;
  const token = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name));
  const min = token(minVar);
  const max = token(maxVar);
  const live = liveColumn(targets);
  showLayoutPref(field);
  return {
    min, max, measure,
    apply: (w) => live.set(Math.max(min, Math.min(max, Math.round(w))) + 'px'),
    persist: () => {
      if (!live.active) return;
      const actual = measure();
      // Eine unsichtbare Spalte misst 0: nichts übernehmen.
      if (actual > 0) setLayoutPref(field, actual);
      live.clear();
    },
    cancel: () => live.clear(),
    reset: () => setLayoutPref(field, null),
  };
}

export function bindColumnResize(handle, { min, max, measure, apply, persist, cancel, reset, collapse = null, grow = 1, axis = 'x', scale = () => 1, steps = [8, 32] }) {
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

  let dragging = false;
  let start = 0;
  let startW = 0;
  let perPx = 1;
  let tip = null; // Tooltip-Text, während des Ziehens abgenommen

  const onMove = (e) => {
    if (!dragging) return;
    apply(startW + grow * (pos(e) - start) * perPx);
  };
  const end = (settle) => {
    if (!dragging) return;
    dragging = false;
    if (tip !== null) handle.dataset.tip = tip;
    handle.classList.remove('dragging');
    document.body.classList.remove(...dragClasses);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('keydown', onEsc, { capture: true });
    settle();
    syncAria();
  };
  const onUp = () => end(persist);
  // Am Fenster und zuerst: der Griff hat beim Ziehen keinen Fokus, und Esc schlösse sonst
  // zugleich, was dahinter offen ist.
  const onEsc = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    end(cancel);
  };

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || dragging) return;
    e.preventDefault();
    dragging = true;
    start = pos(e);
    startW = measure();
    perPx = scale();
    tip = handle.dataset.tip ?? null;
    delete handle.dataset.tip;
    window.dispatchEvent(new CustomEvent(EVT.TOOLTIP_HIDE));
    handle.classList.add('dragging');
    document.body.classList.add(...dragClasses);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp); // vom System abgebrochen: die Breite bis hierher gilt
    window.addEventListener('keydown', onEsc, { capture: true });
  });

  handle.addEventListener('keydown', (e) => {
    let target;
    if (e.key === 'Enter' && !e.isComposing && collapse) { e.preventDefault(); if (!e.repeat) collapse(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); reset(); syncAria(); return; }
    if (e.key === BACK || e.key === FORTH) {
      const step = steps[e.shiftKey ? 1 : 0] * (e.key === FORTH ? 1 : -1);
      target = measure() + grow * step;
    } else if (e.key === 'Home') target = min;
    else if (e.key === 'End') target = max;
    else return;
    e.preventDefault();
    apply(target);
    persist();
    syncAria();
  });

  handle.addEventListener('dblclick', () => { reset(); syncAria(); });
  // Fensterbreite ändert die vw-Deckel und damit die gerenderte Breite.
  window.addEventListener('resize', syncAria);
  // Ein Wert vom Konto (layout-prefs.js) kommt erst nach dem Aufbau des Griffs.
  handle.addEventListener('focus', syncAria);
  syncAria();
  // Verborgen misst die Spalte 0: nachlesen, sobald der Griff erscheint (nicht bei
  // jeder Höhenänderung, der Griff ist so hoch wie der Text daneben).
  let visible = false;
  new ResizeObserver(([{ contentRect: r }]) => {
    const now = r.width > 0 && r.height > 0;
    if (now && !visible) syncAria();
    visible = now;
  }).observe(handle);
  return { syncAria };
}
