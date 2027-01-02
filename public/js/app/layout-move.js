// Auf- und Zugehen von Leisten, Seitenbaum und Ablage als eine Bewegung
// (DESIGN.md «Motion-Patterns»).
//
//   moveLayout(() => { shell.sidebarHidden = true; });   // Leisten: aside-change.js#moveAsides
//
// Der Zustand kippt sofort, das Raster steht sofort in der Endlage; danach laufen
// die Spalten aus ihrer alten Lage dorthin (Web Animations, nur transform und opacity). Why: eine laufende Spaltenbreite bräche einen langen Abschnitt in
// jedem Frame neu um. Eine View Transition hält vor der Bewegung das Bild an.
// Was zugeht, bleibt für seine kurze Ausblende an der alten Stelle stehen
// Leisten aus dem Fluss und ohne Klicks (`data-leaving`, layout/aside-split.css), der Baum
// in seiner Spalte (`data-parking`, layout/sidebar.css). Why: `position`, `visibility` oder
// `pointer-events` am Baum rechnet die Stile aller Zeilen neu, ein Standbild je Wechsel.
import { setInstantShow } from './boot/x-show-guard.js';
import { layoutFits } from './layout-mq.js';
import { shown } from './pane-focus.js';
import { reducedMotion } from '../utils/glide.js';

const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)'; // --ease-out
const MS = 300;                                    // --duration-emphasized
const LEAVE_MS = 150;                              // --duration-slow
const SLIDE = 32;                                  // --space-2xl
const TEXT_SEL = '#editor-card .page-content-view';
const WRAP_PX = 2;                                 // so viel schmaler bricht der Lesetext noch nicht anders um

let running = [];
const leaving = new Map(); // Element → Animation seiner Ausblende
let after = null;

const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height }; };

// Karten des Hauptbereichs, ohne Karten in Karten und ohne Leisten.
function mainCards() {
  return [...document.querySelectorAll('#main-content .card')]
    .filter(el => !el.parentElement.closest('.card, .aside-split-aside') && !el.matches('.aside-split-aside') && shown(el));
}

// Lage von Karten und Lesetext, von Baum und offenen Leisten.
function snapshot() {
  const text = [...document.querySelectorAll(TEXT_SEL)].find(shown);
  const card = text?.closest('#editor-card') || null;
  const tree = document.getElementById('layout-sidebar');
  const panes = new Map([...document.querySelectorAll('.aside-split--beside .aside-split-aside:not(.ablage-popover)')]
    .filter(el => !el.hasAttribute('data-leaving') && shown(el)).map(el => [el, rect(el)]));
  const treeOpen = shown(tree) && !leaving.has(tree) && !tree.closest('.layout--sidebar-drawer');
  return {
    card, text: text ? rect(text) : null, panes,
    cards: new Map(mainCards().map(el => [el, rect(el)])),
    tree: treeOpen ? tree : null,
  };
}

/** Weg des Lesetexts, oder null, wenn er umbricht. */
export function textShift(a, b) {
  if (!a?.text || !b?.text || Math.abs(a.text.width - b.text.width) >= WRAP_PX) return null;
  return a.text.left - b.text.left;
}

function play(el, from, to) {
  const anim = el.animate([from, to], { duration: MS, easing: EASE_OUT });
  running.push(anim);
  return anim;
}

// Die Karten des Hauptbereichs in ihre neue Lage. Eine ihrer Kanten bleibt stehen (beim
// Baum die rechte, bei einer Leiste die linke), ein fester Zuschnitt dort genügt
// (`data-moving`, layout/twocolumn.css). Why: nur `transform` und `opacity` laufen ohne
// Hauptthread; mit bewegtem `clip-path` zeichnet jedes Bild die Karte neu.
function slideCards(before, now, dxText) {
  const layout = document.querySelector('.layout');
  const byTree = !!before.tree !== !!now.tree;
  for (const [el, to] of now.cards) {
    const from = before.cards.get(el);
    if (!from) continue;
    // Ohne Lesetext gleicher Breite läuft die linke Kante mit: dort stehen Titel und Zeilenanfänge.
    const reading = el === now.card;
    const dx = reading && dxText !== null ? dxText : from.left - to.left;
    // Umgebrochener Text blendet ein.
    const fade = reading && dxText === null;
    if (Math.abs(dx) < 1 && !fade) continue;
    layout.setAttribute('data-moving', byTree ? 'tree' : 'aside');
    play(el,
      { transform: `translateX(${dx}px)`, ...(fade && { opacity: 0.4 }) },
      { transform: 'none', ...(fade && { opacity: 1 }) }).onfinish = () => layout.removeAttribute('data-moving');
  }
}

// Was zugeht, bleibt für die Ausblende stehen. Festgehalten werden die offenen Leisten schon
// vor dem Umschalten (die Regel greift erst mit dem `display: none` von x-show): misst dann
// jemand das DOM, wäre sie sonst abgebaut und müsste ganz neu entstehen.
function hold(el, r) {
  el.style.setProperty('--leave-at', `${r.top}px auto auto ${r.left}px`);
  el.style.setProperty('--leave-w', `${r.width}px`);
  el.style.setProperty('--leave-h', `${r.height}px`);
  el.setAttribute('data-leaving', '');
}
function release(el) {
  for (const name of ['--leave-at', '--leave-w', '--leave-h']) el.style.removeProperty(name);
  el.removeAttribute('data-leaving');
}
// Ausblenden: kürzer als das Hereinfahren, damit der Platz schnell frei wirkt.
// `dx`: Weg zum Rand, 0 beim Ablösen an Ort und Stelle.
function leave(el, dx) {
  const anim = el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${dx}px)` }],
    { duration: LEAVE_MS, easing: 'ease', fill: 'forwards' });
  leaving.set(el, anim);
  anim.onfinish = () => endLeave(el);
}
function endLeave(el) {
  const anim = leaving.get(el);
  leaving.delete(el);
  if (el.hasAttribute('data-leaving')) release(el);
  el.removeAttribute('data-parking');
  anim?.cancel();
}

function animate(before, now) {
  const dxText = now.card && now.card === before.card ? textShift(before, now) : null;
  slideCards(before, now, dxText);
  if (now.tree && !before.tree) play(now.tree, { opacity: 0, transform: `translateX(-${SLIDE}px)` }, { opacity: 1, transform: 'none' });
  if (before.tree && !now.tree) {
    // Neben dem Fenster geparkt, für die Ausblende noch am Platz; `over`: die Karte läuft schon darunter.
    before.tree.setAttribute('data-parking', dxText !== null ? 'over' : '');
    leave(before.tree, -SLIDE);
  }
  const swapped = now.panes.size >= before.panes.size;
  for (const el of before.panes.keys()) if (el.hasAttribute('data-leaving')) leave(el, swapped ? 0 : SLIDE);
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

// Der Baum ist schon Spalte, wo für eine Leiste daneben noch kein Platz ist; die Ablage
// allein steht vor den Leisten daneben.
function canMove(tree) {
  return typeof document !== 'undefined' && typeof document.documentElement?.animate === 'function'
    && (tree ? !layoutFits('narrowLayout') : layoutFits('asideBeside') || layoutFits('ablageColumnFits'))
    && !reducedMotion();
}

/** Nach dem Umbau des DOM: während `moveLayout` noch vor dem Messen, sonst im nächsten Frame. */
export function afterLayout(fn) {
  if (after) after.push(fn); else requestAnimationFrame(fn);
}

/**
 * Zustand `apply()` sofort ändern und die Spalten in ihre neue Lage laufen lassen.
 * `tree`: nur der Seitenbaum wechselt.
 */
export function moveLayout(apply, { tree = false } = {}) {
  if (after || !canMove(tree)) { apply(); return; }
  // Mitten in einer Bewegung zählt, was der User sieht, nicht die Endlage.
  const before = snapshot();
  for (const a of running) a.cancel();
  running = [];
  document.querySelector('.layout')?.removeAttribute('data-moving');
  for (const el of [...leaving.keys()]) endLeave(el);
  for (const [el, r] of before.panes) hold(el, r);
  const queue = after = [];
  setInstantShow(true);
  const settle = async () => {
    // Alpine zieht das DOM in Microtasks nach: vor dem nächsten Bild messen, kein nextTick (Timer).
    for (let i = 0; i < 4; i++) await null;
    setInstantShow(false);
    after = null;
    for (const fn of queue) fn();
    for (const el of before.panes.keys()) if (!el.isConnected || el.style.display !== 'none') release(el);
    animate(before, snapshot());
  };
  try { apply(); } finally { settle(); }
}
