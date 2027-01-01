// ⌘/Strg+Shift+1 = Chat der offenen Karte. Dasselbe Kürzel in allen fünf Chats:
//   Abschnitts-Chat                    editor/aside-hotkeys.js (nimmt die Markierung als Zitat mit)
//   Plot-, Ideen-, Recherche-Chat      hier, gebunden über _bind<L>Live (chat-live.js)
//   Buch-Chat                          hier: aus jeder Karte ohne eigenen Chat (Root)
//
// Ein Druck: Chat zu → öffnen, Cursor ins Eingabefeld; offen, Fokus anderswo →
// ins Eingabefeld; Fokus schon im Eingabefeld → Panel schliessen, Fokus zurück.
// Der Buch-Chat ist eine eigene Hauptkarte und bleibt offen.
//
// `event.code` statt `event.key`: Shift+1 ergibt je nach Layout «!» oder «+».

import { openOrClaim } from '../app/nav-intent.js';
import { featureByKey, featureCtx, unavailabilityReasonKey } from '../cards/feature-registry.js';
import { dialogOpen, rememberOrigin, focusOrigin } from '../app/pane-focus.js';
import { focusWhenVisible } from '../utils/focus-when-visible.js';

const BOOK_CHAT_INPUT = '#book-chat-card .chat-input';
// Karten mit eigenem Chat-Panel: dort gehört das Kürzel dem Panel.
const PANEL_CARD_FLAGS = ['showPlotCard', 'showIdeenBoardCard', 'showRechercheCard'];

export function isOpenChatHotkey(event) {
  return !!(event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.code === 'Digit1';
}

/**
 * Chat-Panel neben einer Werkstatt.
 * @param {KeyboardEvent} event
 * @param {object} deps
 * @param {() => boolean} deps.isOpen          Panel offen?
 * @param {() => Promise} deps.toggle          auf-/zuklappen (makeToggleMethod: setzt den Fokus in beide Richtungen)
 * @param {() => HTMLElement|null} deps.input  Eingabefeld des Chats
 * @param {{ el: HTMLElement|null }} deps.origin  Merkplatz: wo der Fokus vorher war
 */
export async function handleOpenChatHotkey(event, { isOpen, toggle, input, origin }) {
  if (!isOpenChatHotkey(event) || event.defaultPrevented) return;
  event.preventDefault();
  if (event.repeat) return;
  const active = document.activeElement;
  if (isOpen() && active === input()) {
    await toggle();
    return;
  }
  if (!isOpen()) { await toggle(); return; }
  rememberOrigin(origin);
  input()?.focus();
}

/** Esc im Eingabefeld: zurück an den Absprung, der Chat bleibt offen (wie im Abschnitts-Chat). */
export function handleLeaveChatKey(event, { isOpen, input, origin }) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  if (!isOpen() || event.target !== input()) return;
  event.preventDefault();
  focusOrigin(origin);
}

/** «Kurz gross» eines Panels setzen; `null` schaltet um. Feld an den drei Werkstatt-Karten. */
export function setAsideZoom(card, on = null) { card.chatAsideZoom = on ?? !card.chatAsideZoom; }

/** ⌘/Strg+Shift+Punkt: Chat-Panel neben einer Werkstatt kurz gross (wie neben dem
 *  Notebook-Editor, aside-hotkeys.js#toggleAsideZoom). Zu → geht gross auf. */
export async function handleAsideZoomHotkey(event, { isOpen, toggle, zoom }) {
  if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.code !== 'Period') return;
  if (event.defaultPrevented) return;
  event.preventDefault();
  if (event.repeat) return;
  if (isOpen()) { zoom(null); return; }
  await toggle();
  if (isOpen()) zoom(true);
}

export const bookChatHotkeyMethods = {
  // Nicht aus einem Editor heraus (wie ⌘/Strg+Shift+F): die Karte ist exklusiv
  // und schlösse ihn mitten im Schreiben.
  handleBookChatHotkey(event) {
    if (!isOpenChatHotkey(event) || event.defaultPrevented) return;
    if (this.showEditorCard || this.showBookEditorCard || this.focusActive) return;
    if (PANEL_CARD_FLAGS.some(flag => this[flag])) return;
    if (dialogOpen()) return;
    if (!this.showBookChatCard && unavailabilityReasonKey(featureByKey('bookchat'), featureCtx())) return;
    event.preventDefault();
    if (event.repeat) return;
    return this.openBookChatFromKeyboard();
  },

  async openBookChatFromKeyboard() {
    await openOrClaim(this, 'showBookChatCard', () => this.toggleBookChatCard());
    // Offene Eingaben der vorigen Karte: der User kann das Verlassen ablehnen.
    if (this.showBookChatCard) focusWhenVisible(BOOK_CHAT_INPUT);
  },
};
