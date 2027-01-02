// Auf- und Zugehen von Leisten, Seitenbaum und Ablage als eine Bewegung
// (DESIGN.md «Motion-Patterns»).
//
//   moveLayout(() => { this.asideSlot = 'chat'; });
//
// Der Zustand kippt sofort, das Raster steht sofort in der Endlage; danach laufen
// die Spalten aus ihrer alten Lage dorthin (Web Animations, nur transform, clip-path
// und opacity). Why: eine laufende Spaltenbreite bräche einen langen Abschnitt in
// jedem Frame neu um. Eine View Transition hält vor der Bewegung das Bild an.
// Was zugeht, bleibt für seine kurze Ausblende an der alten Stelle stehen
// (`data-leaving`, layout/aside-split.css): aus dem Fluss, ohne Klicks.
import { setInstantShow } from './boot/x-show-guard.js';
import { layoutFits } from './layout-mq.js';

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'; // --ease-out
const MS = 300;                                    // --duration-emphasized
const LEAVE_MS = 150;                              // --duration-slow
const SLIDE = 32;                                  // --space-2xl
const TEXT_SEL = '#editor-card .page-content-view';

let running = [];
const leaving = new Map(); // Element → Animation seiner Ausblende
let after = null;

const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };

// Lage von Karte und Lesetext, von Baum und offenen Leisten.
function snapshot() {
  const text = [...document.querySelectorAll(TEXT_SEL)].find(shown);
  const card = text?.closest('#editor-card') || null;
  const tree = document.getElementById('layout-sidebar');
  const panes = new Map([...document.querySelectorAll('.aside-split--beside .aside-split-aside:not(.ablage-popover)')]
    .filter(el => !leaving.has(el) && shown(el)).map(el => [el, rect(el)]));
  const treeOpen = shown(tree) && !leaving.has(tree) && !tree.closest('.layout--sidebar-drawer');
  return {
    card, text: text ? rect(text) : null, cardRect: card ? rect(card) : null, panes,
    tree: treeOpen ? tree : null, treeRect: treeOpen ? rect(tree) : null,
  };
}

/** Startlage der Abschnitts-Karte: Versatz und Zuschnitt, oder null, wenn der Lesetext umbricht. */
export function cardMove(a, b) {
  if (!a?.text || !b?.text || Math.abs(a.text.width - b.text.width) >= 1) return null;
  const dx = a.text.left - b.text.left;
  const clip = (v) => (v > 0 ? v : -SLIDE);
  return {
    dx,
    left: clip(a.cardRect.left - (b.cardRect.left + dx)),
    right: clip(b.cardRect.right + dx - a.cardRect.right),
  };
}

function play(el, from, to) {
  const anim = el.animate([from, to], { duration: MS, easing: EASE_OUT });
  running.push(anim);
}

// Ausblenden, was eben zugegangen ist: kürzer als das Hereinfahren, damit der Platz
// schnell frei wirkt. `dx`: Weg zum Rand, 0 beim Ablösen an Ort und Stelle.
function leave(el, r, dx) {
  const at = { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` };
  el.setAttribute('data-leaving', '');
  const anim = el.animate(
    [{ ...at, opacity: 1, transform: 'none' }, { ...at, opacity: 0, transform: `translateX(${dx}px)` }],
    { duration: LEAVE_MS, easing: 'ease', fill: 'forwards' });
  leaving.set(el, anim);
  anim.onfinish = () => endLeave(el);
}
function endLeave(el) {
  const anim = leaving.get(el);
  leaving.delete(el);
  el.removeAttribute('data-leaving');
  anim?.cancel();
}

function animate(before, now) {
  if (now.card && now.card === before.card) {
    const m = cardMove(before, now);
    if (!m) play(now.card, { opacity: 0.4 }, { opacity: 1 });
    else if (Math.abs(m.dx) >= 1 || m.left > 0 || m.right > 0) {
      play(now.card,
        { transform: `translateX(${m.dx}px)`, clipPath: `inset(-${SLIDE}px ${m.right}px -${SLIDE}px ${m.left}px)` },
        { transform: 'none', clipPath: `inset(-${SLIDE}px)` });
    }
  }
  if (now.tree && !before.tree) play(now.tree, { opacity: 0, transform: `translateX(-${SLIDE}px)` }, { opacity: 1, transform: 'none' });
  // Der Baum ist jetzt Schublade ausserhalb des Fensters, für die Ausblende steht er noch am Platz.
  if (before.tree && !now.tree) leave(before.tree, before.treeRect, -SLIDE);
  const swapped = now.panes.size >= before.panes.size;
  for (const [el, r] of before.panes) {
    if (!now.panes.has(el) && el.isConnected && !shown(el)) leave(el, r, swapped ? 0 : SLIDE);
  }
  for (const [el, r] of now.panes) {
    const old = before.panes.get(el);
    // Das eigene Einblenden der Karte (`cardFadeIn`) macht hier die Leiste.
    for (const a of el.getAnimations()) if (a.animationName === 'cardFadeIn') a.cancel();
    if (!old) {
      // Löst sie eine andere ab, blendet sie an deren Platz ein statt hereinzufahren.
      const replaces = before.panes.size > 0 && now.panes.size <= before.panes.size;
      play(el, { opacity: 0, transform: replaces ? 'none' : `translateX(${SLIDE}px)` }, { opacity: 1, transform: 'none' });
    } else if (Math.abs(old.top - r.top) >= 1 || Math.abs(old.left - r.left) >= 1) {
      play(el, { transform: `translate(${old.left - r.left}px, ${old.top - r.top}px)` }, { transform: 'none' });
    }
  }
}

function canMove() {
  return typeof document !== 'undefined' && typeof document.documentElement?.animate === 'function'
    && layoutFits('asideBeside')
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Nach dem Umbau des DOM: während `moveLayout` noch vor dem Messen, sonst im nächsten Frame. */
export function afterLayout(fn) {
  if (after) after.push(fn); else requestAnimationFrame(fn);
}

/** Zustand `apply()` sofort ändern und die Spalten in ihre neue Lage laufen lassen. */
export function moveLayout(apply) {
  if (after || !canMove()) { apply(); return; }
  // Mitten in einer Bewegung zählt, was der User sieht, nicht die Endlage.
  const before = snapshot();
  for (const a of running) a.cancel();
  running = [];
  for (const el of [...leaving.keys()]) endLeave(el);
  const queue = after = [];
  setInstantShow(true);
  const settle = async () => {
    // Alpine zieht das DOM in Microtasks nach: vor dem nächsten Bild messen, kein nextTick (Timer).
    for (let i = 0; i < 4; i++) await null;
    setInstantShow(false);
    after = null;
    for (const fn of queue) fn();
    animate(before, snapshot());
  };
  try { apply(); } finally { settle(); }
}
