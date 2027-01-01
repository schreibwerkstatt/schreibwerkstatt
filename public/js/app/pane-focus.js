// Wohin der Fokus geht, wenn sein Element mit einer Leiste oder einem Griff
// verschwindet. Why: er fiele sonst auf <body>, und im Bearbeiten-Modus tippte
// man ins Leere. Genutzt von den Leisten (app-view/aside.js, pane-hotkeys.js,
// editor/aside-hotkeys.js) und den Chats neben einer Werkstatt (chat/).

const ASIDE_SEL = '.aside-split-aside';
// Wohin der Fokus in einer Leiste geht: Eingabefeld, sonst Reiter, sonst der Verlauf.
const ASIDE_TARGETS = ['.chat-input:not(:disabled), .ideen-input:not(:disabled)', '.tabs-btn[aria-selected="true"]', '.aside-split-scroll[tabindex], .section-peek__body', 'button, a[href]'];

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

export const focusAside = (aside) => firstShown(aside, ASIDE_TARGETS)?.focus();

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
