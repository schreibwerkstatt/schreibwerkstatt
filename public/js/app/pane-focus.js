// Wohin der Fokus geht, wenn sein Element mit einer Leiste oder einem Griff
// verschwindet. Why: er fiele sonst auf <body>, und im Bearbeiten-Modus tippte
// man ins Leere. Genutzt von den Leisten (app-view/aside.js, pane-hotkeys.js,
// editor/aside-hotkeys.js) und den Chats neben einer Werkstatt (chat/).

const ASIDE_SEL = '.aside-split-aside';
// Wohin der Fokus in einer Leiste geht: Eingabefeld, sonst Reiter, sonst der Verlauf.
const ASIDE_TARGETS = ['.chat-input:not(:disabled), .ideen-input:not(:disabled)', '.tabs-btn[aria-selected="true"]', '.aside-split-scroll[tabindex], .section-peek__body', 'button:not(:disabled), a[href]'];

export const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

export function firstShown(root, selectors) {
  for (const sel of selectors) {
    const el = [...root.querySelectorAll(sel)].find(shown);
    if (el) return el;
  }
  return null;
}

/** Liegt ein Dialog darüber? Dann bewegen Kürzel dahinter nichts. */
export const dialogOpen = () => typeof document !== 'undefined' && !!document.querySelector('dialog[open]');

/** Steht ein Dialog vor `el`? Was im Dialog selbst liegt, bleibt bedienbar. */
export const behindDialog = (el) => dialogOpen() && !el?.closest?.('dialog[open]');

// ── Vorspann aller Kürzel für Bereiche, Leisten und Chats ──
/** Ist die Taste schon verbraucht, oder liegt ein Dialog darüber? */
export const hotkeyBlocked = (event) => !!event.defaultPrevented || !!event.isComposing || dialogOpen();

/**
 * Taste verbrauchen und wirken; gehalten wirkt sie einmal. Liegt der Seitenbaum als
 * Schublade davor, schliesst er zuerst: seine Fokusfalle (`x-trap`) hielte den Fokus fest.
 * @param {object} root  Wurzel
 */
export function takeHotkey(root, event, act) {
  event.preventDefault();
  if (event.repeat) return undefined;
  if (!root?.$store?.shell?.sidebarDrawerOpen) return act();
  root.closeSidebarDrawer();
  // Die Falle gibt den Fokus in einem Timer zurück, den sie erst beim Nachziehen des DOM
  // stellt: erst der zweite eigene Timer läuft sicher danach.
  return new Promise(done => setTimeout(() => setTimeout(() => done(act()))));
}

/** Steht der Fokus am Eingabefeld der Leiste? Gesperrt (Lauf in einem anderen Tab) nimmt
 *  es keinen an: dann zählt die ganze Leiste. */
export function atAsideInput(input) {
  const el = document.activeElement;
  return !!input && (el === input || (!!input.disabled && !!input.closest(ASIDE_SEL)?.contains(el)));
}

/** Ins Eingabefeld der Leiste, ist es gesperrt, in die Leiste selbst. */
export function focusAsideInput(input) {
  if (input?.disabled) focusAside(input.closest(ASIDE_SEL));
  else input?.focus();
}

export const focusAside = (aside) => aside && firstShown(aside, ASIDE_TARGETS)?.focus();

export const focusMainContent = () => document.getElementById('main-content')?.focus({ preventScroll: true });

/** Steht der Fokus per Tastatur in einer Leiste? Nach einem Klick bleibt er, wo er
 *  ist: auf Touch ginge sonst beim Schliessen die Bildschirmtastatur auf. */
export function keyboardInAside() {
  const el = typeof document !== 'undefined' ? document.activeElement : null;
  return !!el?.closest?.(ASIDE_SEL) && el.matches(':focus-visible');
}

/** «Kurz gross» blendet den Breitengriff aus: lag der Fokus darauf, geht er in die Leiste. */
export function leaveSplitHandle() {
  const handle = typeof document !== 'undefined' ? document.activeElement?.closest?.('.aside-split-handle') : null;
  const aside = handle && [...handle.parentElement.querySelectorAll(ASIDE_SEL)].find(shown);
  if (aside) focusAside(aside);
}

// Absprung in den Chat neben einer Werkstatt; es ist höchstens einer offen.
export const chatOrigin = { el: null };

/** Absprung merken. Elemente in der Leiste selbst zählen nicht. */
export function rememberOrigin(origin) {
  const el = document.activeElement;
  if (el?.closest?.(ASIDE_SEL)) return;
  origin.el = el && el !== document.body ? el : null;
}

/** Zurück an den Absprung, sonst in den Hauptbereich. Er bleibt gemerkt: nach Esc
 *  steht der Chat noch offen und kann danach geschlossen werden. */
export function focusOrigin(origin) {
  const el = origin.el;
  if (el?.isConnected && shown(el)) el.focus({ preventScroll: true });
  else focusMainContent();
}
