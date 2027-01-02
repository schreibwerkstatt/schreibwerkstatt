// Gemeinsamer Scroll-Helfer für Sprünge (Karte öffnen, Zeile anspringen,
// Fundstelle markieren). Smooth-Scroll ist auf dem Handy empfindlich: eine
// Animation, die startet, während sich das Layout oder der sichtbare Bereich
// noch ändert, landet daneben oder wird vom Browser abgebrochen.
//
// Wartet deshalb, bis das Ziel im DOM UND an seinem Platz ist. Cold-Open:
// toggleXxxCard öffnet die Karte, deren Lifecycle-Load aber async läuft und vom
// Toggle nicht awaited wird → bei $nextTick fehlt die erst nach dem Fetch
// gerenderte Listenzeile noch.
//
// „Im DOM" allein reicht nicht: im ersten Frame nach dem Einfügen steht die
// Zeile noch bei 0 und das Dokument ist kaum höher als das Fenster — ein Scroll
// dorthin ist dann ein No-op, und wenn die Liste danach fertig aufbaut, liegt
// das Ziel unbemerkt unterhalb des Bildes. Darum wird auf eine **stabile
// dokument-absolute Position** gewartet (zwei Frames gleich). Absolut gemessen,
// nicht relativ zum Fenster: der Wert ändert sich dann nur durch Layout, nicht
// durch einen laufenden Scroll.
//
// Zweite Bedingung: die Bildschirmtastatur. Kommt der Sprung aus einem
// Textfeld (Command-Palette, Suche), fährt die Tastatur nach dem Blur noch
// ~300 ms zu und vergrössert dabei den visualViewport. Ein Smooth-Scroll in
// dieser Zeit bricht Chrome auf Android ab oder verrechnet ihn. Gewartet wird,
// solange die Tastatur offen ist, aber kein Textfeld mehr den Fokus hält (sie
// fährt also gleich zu), und solange sich die Höhe des visualViewport ändert.
// Bleibt ein Textfeld fokussiert, bleibt die Tastatur offen — dann wird nicht
// auf sie gewartet.
//
// Dritte Bedingung: keine laufende Animation am Ziel oder darüber (siehe
// `_animating`).
//
// Bleibt etwas bis zum Ende des Budgets in Bewegung, wird trotzdem gescrollt —
// lieber ungenau als gar nicht. Ein neuer Aufruf verwirft einen noch wartenden
// älteren: sonst liefe der ältere Sprung nach dem neueren los.

import { scrollMotion } from './glide.js';

// Ab dieser Differenz zwischen Fensterhöhe und sichtbarem Bereich gilt die
// Tastatur als offen (Adressleiste/Browser-UI liegen deutlich darunter).
const KEYBOARD_MIN_PX = 120;

let _seq = 0;

// Textfeld im Sinne der Bildschirmtastatur: es hält sie offen, solange es den
// Fokus hat.
export function isTextEntry(el) {
  if (!el || el === document.body) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return !el.readOnly;
  if (el.tagName === 'INPUT') {
    return !el.readOnly
      && !/^(button|checkbox|radio|range|submit|reset|file|color|image|hidden)$/i.test(el.type || '');
  }
  return false;
}

function _keyboardOpen() {
  const vv = window.visualViewport;
  if (!vv) return false;
  // `* scale`: beim Pinch-Zoom schrumpft vv.height ohne Tastatur.
  return window.innerHeight - vv.height * vv.scale > KEYBOARD_MIN_PX;
}

function _keyboardClosing() {
  return _keyboardOpen() && !isTextEntry(document.activeElement);
}

// Läuft am Ziel oder einem Vorfahren eine endliche Animation (Karten-Eingang
// `cardFadeIn` schiebt per translateY)? Die gemessene Position enthält den
// Transform; ein Scroll jetzt landet um den Rest der Animation daneben.
// Endlose Animationen (Spinner) zählen nicht, sie enden nie.
function _animating(el) {
  for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
    const anims = n.getAnimations?.() || [];
    if (anims.some(a => a.playState === 'running'
      && a.effect?.getComputedTiming?.().endTime !== Infinity)) return true;
  }
  return false;
}

// Verwirft einen noch wartenden Sprung (z.B. weil der Aufrufer selbst sofort
// scrollt).
export function cancelPendingScroll() {
  _seq += 1;
}

// `target`: CSS-Selektor oder Funktion, die das Element liefert (oder null).
// `block`: wie scrollIntoView, oder Funktion `(el) => block` (beim Scroll gefragt). `tries`: Frame-Budget (~1 s).
// `inline`: waagrecht, wie scrollIntoView. `onScroll(el)`: läuft mit dem Ziel, sobald der Scroll startet.
export function scrollToWhenReady(target, { block = 'center', inline = 'nearest', tries = 60, onScroll } = {}) {
  const seq = ++_seq;
  let lastOffset = null;
  let lastHeight = null;
  let lastVv = null;
  const find = typeof target === 'function' ? target : () => document.querySelector(target);
  const step = (left) => {
    if (seq !== _seq) return;
    const el = find();
    if (!el) {
      if (left > 0) requestAnimationFrame(() => step(left - 1));
      return;
    }
    const rect = el.getBoundingClientRect();
    const offset = Math.round(rect.top + window.scrollY);
    // Auch die Höhe: ein Detail, das gerade aufklappt, lässt die Oberkante stehen.
    const height = Math.round(rect.height);
    const vvH = Math.round(window.visualViewport?.height ?? 0);
    const settling = offset !== lastOffset || height !== lastHeight || vvH !== lastVv
      || _keyboardClosing() || _animating(el);
    lastOffset = offset;
    lastHeight = height;
    lastVv = vvH;
    if (settling && left > 0) {
      requestAnimationFrame(() => step(left - 1));
      return;
    }
    el.scrollIntoView({ behavior: scrollMotion(), block: typeof block === 'function' ? block(el) : block, inline });
    onScroll?.(el);
  };
  step(tries);
}

// Gewählte Listenzeile samt aufgeklapptem Detail zeigen, mit so wenig Scroll wie
// möglich: steht alles im Bild, bleibt die Liste stehen. Was höher ist als das
// Fenster, beginnt oben. Zeile und Detail einer `.entity-row` teilen sich den Kasten.
// Aus einem `$nextTick` nach der Auswahl rufen: dann ist das Aufklappen angestossen.
export function revealOpenRow(row) {
  const box = row.matches('.entity-row') ? row.parentElement : row;
  scrollToWhenReady(() => (box.isConnected ? box : null), {
    block: (el) => (el.getBoundingClientRect().height > window.innerHeight ? 'start' : 'nearest'),
  });
}

const FLASH_MS = 1600;
const _flashTimers = new WeakMap();

// Zeile kurz aufleuchten lassen; ein zweites Mal vor dem Ende startet neu.
export function flashRow(el, flashClass) {
  clearTimeout(_flashTimers.get(el));
  el.classList.remove(flashClass);
  void el.offsetWidth; // Reflow → Animation startet auch beim zweiten Mal neu
  el.classList.add(flashClass);
  _flashTimers.set(el, setTimeout(() => el.classList.remove(flashClass), FLASH_MS));
}

// Listenzeile anspringen und kurz aufleuchten lassen (Permalink, neu angelegt).
// Wartet, bis die Zeile wirklich gerendert ist: öffnet die Karte wieder, steht ihre
// Liste schon im DOM, x-show blendet sie aber erst einen Frame später ein — ein
// Scroll auf ein ausgeblendetes Ziel bewirkt nichts.
export function jumpToRow(find, flashClass, { block = 'center' } = {}) {
  scrollToWhenReady(() => {
    const el = find();
    return el?.getClientRects().length ? el : null;
  }, {
    block,
    onScroll: (el) => flashRow(el, flashClass),
  });
}
