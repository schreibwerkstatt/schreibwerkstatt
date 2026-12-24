// Geometrie der Wort-Popover (word-popover.js: LanguageTool-Befund,
// Stilmarkierung) und des Listen-Popovers der Formularfelder — pure
// DOM-Mathematik ohne Controller-State. Der Popover wird ins Scroll-Layer
// eingehaengt, damit Scroll ihn physisch mitnimmt (kein JS-Reposition, kein
// 1-Frame-Trail):
//
//   - scrollEl == window/scrollingElement: Popover an <body>, position absolute
//     in Dokument-Koordinaten (anchorRect + window.scrollX/Y). Window-Scroll
//     bewegt body-Kinder nativ. Gilt fuer den Bucheditor und die Formularfelder.
//   - scrollEl interner Container (Notebook=.page-content-view--editing,
//     Focus=.focus-editor__content, beide gleichzeitig contenteditable):
//     Popover als Kind dort einhaengen, position absolute in
//     Scroll-Content-Koordinaten. Er ist contenteditable="false" und damit eine
//     nicht-editbare Insel; Caret/Selection greift nicht hinein.
//   - Liegt der Anker in einem offenen <dialog> oder im Element-Vollbild, ist
//     <body> unsichtbar (hinter dem Top-Layer). Dann wird das Top-Layer-Element
//     selbst Host — Wahl ueber fullscreen.js#topLayerHost, dieselbe SSoT wie
//     Tooltip und Aktionsmenue. Im Dialog `position: fixed` (siehe
//     _positionFixed), im Vollbild absolut wie im Scroll-Container.

import { topLayerHost } from '../fullscreen.js';
import { layoutWidth } from '../viewport-band.js';

const PADDING = 8;
const GAP = 4;
// Kleinste sinnvolle gekappte Hoehe (Header + eine Vorschlagszeile).
const MIN_CAPPED = 96;

// Waehlt das Host-Element. `anchorNode` = Knoten des beanstandeten Worts bzw.
// das Formularfeld (fuer die Top-Layer-Wahl). Der Host muss Offset-Parent eines
// absolut positionierten Kindes sein — das stellt der Aufrufer per
// `ensurePositioned` sicher (und setzt es beim Schliessen zurueck).
// Naechster scrollende Vorfahr (overflow-y auto/scroll/overlay), sonst window.
// Startet beim Elternelement: ein Root, der selbst scrollt, wird explizit
// als scrollContainer uebergeben (dispatch.js).
export function findScrollParent(el) {
  let p = el.parentElement;
  while (p) {
    const s = getComputedStyle(p);
    if (/(auto|scroll|overlay)/.test(s.overflowY)) return p;
    p = p.parentElement;
  }
  return window;
}

export function resolvePopoverHost(scrollEl, anchorNode) {
  const top = topLayerHost(anchorNode);
  const useScroller = scrollEl
    && scrollEl !== window
    && scrollEl !== document.scrollingElement
    && scrollEl !== document.documentElement
    && scrollEl !== document.body
    && (top === document.body || top.contains(scrollEl));
  return useScroller ? scrollEl : top;
}

// `position: static` -> `relative`, damit der Host Offset-Parent wird. Liefert
// die Ruecknahme (No-Op, wenn nichts gesetzt wurde): das Inline-Style soll den
// Popover nicht ueberleben.
export function ensurePositioned(host) {
  if (host === document.body || getComputedStyle(host).position !== 'static') return () => {};
  host.style.position = 'relative';
  return () => { if (host.style.position === 'relative') host.style.position = ''; };
}

export function positionPopover(el, anchorRect, host) {
  if (host === document.body) _positionInBodyAbsolute(el, anchorRect);
  else if (host.matches?.('dialog[open]')) _positionFixed(el, anchorRect);
  else _positionInsideScroller(el, anchorRect, host);
}

// Im offenen <dialog>: `position: fixed` in Viewport-Koordinaten. Der Dialog
// clippt mit `overflow: auto` jedes absolut positionierte Kind auf seine oft
// knappe Hoehe (Tabellen-Zellenfeld: Popover abgeschnitten, Vorschlaege nicht
// klickbar); ein fixed-Kind entkommt dem, weil sein Containing-Block der
// Viewport ist, nicht der Dialog.
function _positionFixed(el, anchorRect) {
  el.style.position = 'fixed';
  const vw = layoutWidth();
  const viewportTop = placeVertical(el, anchorRect, 0, window.innerHeight);
  const pr = el.getBoundingClientRect();
  let viewportLeft = anchorRect.left;
  if (viewportLeft + pr.width + PADDING > vw) {
    viewportLeft = Math.max(PADDING, vw - pr.width - PADDING);
  }
  el.style.left = `${viewportLeft}px`;
  el.style.top  = `${viewportTop}px`;
}

function _positionInsideScroller(el, anchorRect, host) {
  const hostRect = host.getBoundingClientRect();
  // Absolut positionierte Kinder messen ab der Innenkante (Padding-Box) des
  // Hosts, getBoundingClientRect liefert die Aussenkante: der Rahmen (Notebook:
  // 5px links) wird abgezogen, sonst sitzt der Popover um ihn versetzt.
  const innerLeft = hostRect.left + (host.clientLeft || 0);
  const innerTop = hostRect.top + (host.clientTop || 0);
  // Vertical: clamp/flip gegen den SICHTBAREN Host-Bereich, nicht gegen das
  // Window. Der Notebook-Scroller hat max-height:70vh + overflow-y:auto; sein
  // sichtbarer Boden liegt darum meist deutlich oberhalb von innerHeight.
  // Ein nach unten platziertes Popover an den letzten Zeilen passt zwar ins
  // Window, ragt aber unter den Scroller-Sichtbereich — overflow:auto clippt
  // es weg ("verrutscht ganz unten", v.a. Edge). Schnittmenge Host∩Window.
  const visTop = Math.max(hostRect.top, 0);
  const visBottom = Math.min(hostRect.bottom, window.innerHeight);
  const viewportTop = placeVertical(el, anchorRect, visTop, visBottom);
  // Horizontal: clamp gegen Host-Sichtbereich (Popover bleibt im Scroll-Slot).
  const pr = el.getBoundingClientRect();
  let viewportLeft = anchorRect.left;
  const hostRight = innerLeft + host.clientWidth;
  if (viewportLeft + pr.width + PADDING > hostRight) {
    viewportLeft = Math.max(innerLeft + PADDING, hostRight - pr.width - PADDING);
  }
  if (viewportLeft < innerLeft + PADDING) viewportLeft = innerLeft + PADDING;
  el.style.left = `${viewportLeft - innerLeft + host.scrollLeft}px`;
  el.style.top  = `${viewportTop  - innerTop  + host.scrollTop}px`;
}

function _positionInBodyAbsolute(el, anchorRect) {
  const vw = layoutWidth();
  const viewportTop = placeVertical(el, anchorRect, 0, window.innerHeight);
  const pr = el.getBoundingClientRect();
  let viewportLeft = anchorRect.left;
  if (viewportLeft + pr.width + PADDING > vw) {
    viewportLeft = Math.max(PADDING, vw - pr.width - PADDING);
  }
  el.style.left = `${viewportLeft + window.scrollX}px`;
  el.style.top  = `${viewportTop  + window.scrollY}px`;
}

// Vertikale Platzierung im sichtbaren Band [visTop, visBottom]: unter dem Anker,
// sonst darueber. Passt der Popover auf keiner Seite, kommt er auf die
// geraeumigere und wird per max-height auf deren Platz gekappt (scrollt
// intern) — er wird NIE auf den Anker geklemmt. Ein Popover ueber dem Wort
// nimmt dem User das Wort weg: kein Klick, keine Selektion mehr darin.
// Liefert die Viewport-Oberkante.
export function placeVertical(el, anchorRect, visTop, visBottom) {
  el.style.maxHeight = '';
  const h = el.getBoundingClientRect().height;
  const below = anchorRect.bottom + GAP;
  const spaceBelow = visBottom - PADDING - below;
  const spaceAbove = anchorRect.top - GAP - (visTop + PADDING);
  if (h <= spaceBelow) return below;
  if (h <= spaceAbove) return anchorRect.top - GAP - h;
  // Unterhalb bleibt der Fallback auch bei wenig Platz: dort ragt der Popover
  // hoechstens aus dem Sichtbereich (scrollbar), deckt aber nichts zu.
  if (spaceAbove > spaceBelow && spaceAbove >= MIN_CAPPED) {
    el.style.maxHeight = `${spaceAbove}px`;
    return anchorRect.top - GAP - spaceAbove;
  }
  if (spaceBelow >= MIN_CAPPED) el.style.maxHeight = `${spaceBelow}px`;
  return below;
}
