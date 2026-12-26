// Geteilter Tooltip-Layer für [data-tip].
// Ein einziges DOM-Element wird bei Hover/Focus auf ein [data-tip]-Element
// positioniert und befüllt. Hält die Pseudo-Slots auf den Targets frei,
// damit ::before/::after dort für eigene Decorations verfügbar bleiben.
import { EVT } from './events.js';
import { installFloatingDismiss, makeRemovalWatcher } from './floating-dismiss.js';
import { mountInTopLayer } from './fullscreen.js';
import { layoutWidth } from './viewport-band.js';

(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__tooltipLayerInstalled) return;
  window.__tooltipLayerInstalled = true;

  let layer = null;
  let arrow = null;
  let bubble = null;
  let currentTarget = null;
  // Mauszeiger-Höhe für Ziele mit data-tip-at="pointer"; null = Anzeige per Tastatur.
  let pointerY = null;

  // Quell-Element kann aus dem DOM fallen, während der Tooltip sichtbar ist
  // (Alpine x-show/Re-Render, Karten-/Seitenwechsel, Button rendert sich beim
  // Klick selbst neu). Dabei feuert kein mouseout — das Element wird nicht
  // verlassen, sondern entfernt. Ohne diesen Watcher bliebe der Tooltip
  // verwaist stehen, bis der nächste Hover/Klick ihn wegräumt.
  const removalWatcher = makeRemovalWatcher(() => currentTarget, () => hide());

  function ensureLayer() {
    if (layer) return;
    layer = document.createElement('div');
    layer.className = 'tip-layer';
    layer.setAttribute('role', 'tooltip');
    layer.setAttribute('aria-hidden', 'true');
    bubble = document.createElement('div');
    bubble.className = 'tip-bubble';
    arrow = document.createElement('div');
    arrow.className = 'tip-arrow';
    layer.appendChild(bubble);
    layer.appendChild(arrow);
    document.body.appendChild(layer);
  }

  // Offenes <dialog> UND Native-Vollbild (Plot-/Motiv-/Recherche-/Bucheditor-Karte)
  // rendern im Top-Layer; Body-Kinder liegen dahinter und sind unsichtbar. Layer
  // pro Anzeige zum Ziel umhaengen — Wahl der Ebene in fullscreen.js#topLayerHost.
  function reparentLayer(target) {
    mountInTopLayer(layer, target);
  }

  function hide() {
    currentTarget = null;
    if (removalWatcher) removalWatcher.disconnect();
    if (!layer) return;
    layer.classList.remove('tip-visible');
    layer.setAttribute('aria-hidden', 'true');
  }

  // Ein Ziel mit `display: contents` (z.B. Grid-Zeilen, deren Zellen im
  // Eltern-Raster liegen) hat keine eigene Box — getBoundingClientRect() ist
  // 0/0/0/0 und der Tooltip landete oben links. Dann die Fläche des Inhalts nehmen.
  // Ein Ziel mit data-tip-at="pointer" ist hoch und kann aus dem Fenster ragen
  // (Lesbarkeits-Streifen eines langen Absatzes): Anker ist dort die Höhe des
  // Mauszeigers, nicht die Oberkante des Ziels.
  const POINTER_H = 18; // Platz für den Zeiger, falls der Tooltip darunter steht
  const atPointer = (target) => target.dataset?.tipAt === 'pointer';
  function anchorRect(target) {
    const rect = target.getBoundingClientRect();
    if (pointerY !== null && atPointer(target)) {
      return { left: rect.left, width: rect.width, top: pointerY, bottom: pointerY + POINTER_H };
    }
    if (rect.width || rect.height || !target.firstChild) return rect;
    const range = document.createRange();
    range.selectNodeContents(target);
    return range.getBoundingClientRect();
  }

  function position(target) {
    if (!layer) return;
    // Vor dem Messen die Inline-Position neutralisieren: ein fixed/auto-width
    // Element berechnet seine Shrink-to-fit-Breite aus (Viewport − left). Ein
    // stale `left` vom vorher gezeigten Tooltip (rechtsbündige Header-Icons)
    // engt den Platz ein → langer Text bricht um → offsetWidth misst falsch.
    layer.style.left = '0px';
    layer.style.top = '0px';
    const rect = anchorRect(target);
    const lw = layer.offsetWidth;
    const lh = layer.offsetHeight;
    const margin = 8;
    let left = rect.left + rect.width / 2 - lw / 2;
    let top = rect.top - lh - 6;
    let placement = 'top';
    // data-tip-side="bottom" am Ziel oder einem Vorfahren: Vorzugsseite unten
    // (Bubble-Toolbar unter der Markierung — oben läge der markierte Text).
    const below = target.closest('[data-tip-side]')?.dataset.tipSide === 'bottom'
      && rect.bottom + 6 + lh + margin <= window.innerHeight;
    if (below || top < margin) {
      top = rect.bottom + 6;
      placement = 'bottom';
    }
    const maxLeft = layoutWidth() - lw - margin;
    if (left < margin) left = margin;
    else if (left > maxLeft) left = maxLeft;
    layer.style.left = Math.round(left) + 'px';
    layer.style.top = Math.round(top) + 'px';
    layer.dataset.placement = placement;
    const arrowLeft = rect.left + rect.width / 2 - left;
    arrow.style.left = Math.round(arrowLeft) + 'px';
  }

  function show(target) {
    const text = target.getAttribute('data-tip');
    if (!text) {
      hide();
      return;
    }
    ensureLayer();
    reparentLayer(target);
    currentTarget = target;
    bubble.textContent = text;
    layer.classList.add('tip-visible');
    layer.setAttribute('aria-hidden', 'false');
    position(target);
    if (removalWatcher) {
      removalWatcher.observe(document.body, { childList: true, subtree: true });
    }
  }

  function findTip(node) {
    if (!node || node.nodeType !== 1) return null;
    return node.closest('[data-tip]');
  }

  // Touch kennt kein Hover: ein Tap liefert emulierte mouseover-/focus-Events,
  // und der Tooltip bliebe danach über dem angetippten Knopf stehen, bis der
  // nächste Tap irgendwo ihn wegräumt (oft über dem Popover, das der Tap
  // gerade öffnete). Nach einer Touch-/Stift-Berührung darum keine Tooltips aus
  // Maus-Emulation oder Tap-Fokus — Tastatur-Fokus (Tab) zeigt sie weiter.
  const TOUCH_GRACE_MS = 800;
  let lastTouchAt = -Infinity;
  const fromTouch = () => performance.now() - lastTouchAt < TOUCH_GRACE_MS;
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    lastTouchAt = performance.now();
    hide();
  }, { capture: true, passive: true });

  document.addEventListener('mouseover', (e) => {
    if (fromTouch()) return;
    const t = findTip(e.target);
    pointerY = e.clientY;
    if (t && t !== currentTarget) show(t);
    else if (!t && currentTarget) hide();
  });
  document.addEventListener('mousemove', (e) => {
    if (fromTouch()) return;
    const t = findTip(e.target);
    if (!t || !atPointer(t)) return;
    pointerY = e.clientY;
    // Scrollen blendet den Tooltip aus, ohne dass die Maus ein hohes Ziel
    // verlässt (kein neues mouseover): die nächste Bewegung holt ihn zurück.
    if (t === currentTarget) position(t);
    else show(t);
  }, { passive: true });
  document.addEventListener('mouseout', (e) => {
    if (!currentTarget) return;
    const next = e.relatedTarget;
    if (next && currentTarget.contains(next)) return;
    if (next && findTip(next) === currentTarget) return;
    hide();
  });
  // Fokus zeigt den Tooltip nur, wenn er von der Tastatur kommt
  // (`:focus-visible`). Programmatischer Fokus nach einem Mausklick — etwa
  // `showModal()`, das den ersten Knopf im Dialog fokussiert — liess ihn sonst
  // für einen Frame aufblitzen, bis die nächste Maus-Grenze ihn wegräumte.
  const keyboardFocus = (el) => {
    try { return el.matches(':focus-visible'); } catch { return true; }
  };
  document.addEventListener('focusin', (e) => {
    if (fromTouch()) return;
    if (!keyboardFocus(e.target)) return;
    const t = findTip(e.target);
    pointerY = null;
    if (t) show(t);
  });
  installFloatingDismiss(hide);
  // Programmatisches Ausblenden (z.B. wenn ein Klick ein Popover über demselben
  // Trigger öffnet und der Hover-Tooltip sonst darüber hängen bliebe).
  window.addEventListener(EVT.TOOLTIP_HIDE, hide);
})();
