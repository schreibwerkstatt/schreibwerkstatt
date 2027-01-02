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
import { atAsideInput, focusAsideInput, hotkeyBlocked, rememberOrigin, focusOrigin, takeHotkey } from '../app/pane-focus.js';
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
  if (!isOpenChatHotkey(event) || hotkeyBlocked(event)) return;
  await takeHotkey(globalThis.window?.__app, event, async () => {
    if (!isOpen() || atAsideInput(input())) { await toggle(); return; }
    rememberOrigin(origin);
    focusAsideInput(input());
  });
}

/** Esc im Eingabefeld: zurück an den Absprung, der Chat bleibt offen (wie im Abschnitts-Chat). */
export function handleLeaveChatKey(event, { isOpen, input, origin }) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  if (!isOpen() || event.target !== input()) return;
  event.preventDefault();
  focusOrigin(origin);
}

/** ⌘/Strg+Shift+Punkt: Chat-Panel neben einer Werkstatt kurz gross (wie neben dem
 *  Notebook-Editor, aside-hotkeys.js#toggleAsideZoom). Zu → geht gross auf. */
export async function handleAsideZoomHotkey(event, { isOpen, toggle, zoom }) {
  if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.altKey || event.code !== 'Period') return;
  if (hotkeyBlocked(event)) return;
  await takeHotkey(globalThis.window?.__app, event, async () => {
    if (!isOpen()) await toggle();
    if (isOpen()) zoom();
  });
}

export const bookChatHotkeyMethods = {
  // Nicht aus einem Editor heraus (wie ⌘/Strg+Shift+F): die Karte ist exklusiv
  // und schlösse ihn mitten im Schreiben.
  handleBookChatHotkey(event) {
    if (!isOpenChatHotkey(event) || hotkeyBlocked(event)) return;
    if (this.showEditorCard || this.showBookEditorCard || this.focusActive) return;
    if (PANEL_CARD_FLAGS.some(flag => this[flag])) return;
    if (!this.showBookChatCard && unavailabilityReasonKey(featureByKey('bookchat'), featureCtx())) return;
    return takeHotkey(this, event, () => this.openBookChatFromKeyboard());
  },

  async openBookChatFromKeyboard() {
    await openOrClaim(this, 'showBookChatCard', () => this.toggleBookChatCard());
    // Offene Eingaben der vorigen Karte: der User kann das Verlassen ablehnen.
    if (this.showBookChatCard) focusWhenVisible(BOOK_CHAT_INPUT);
  },
};
