// ⌘/Strg+Shift+O = neues Gespräch — dieselbe Wirkung wie der Plus-Knopf im
// Kartenkopf, danach steht der Cursor im Eingabefeld. Alle fünf Chats, gebunden
// über _bind<L>Live (chat-live.js).
//
// Der Listener hängt am Fenster, nicht an der Karte: nach einem Klick in den
// Verlauf oder in den Text daneben liegt der Fokus ausserhalb des Chats. Welcher
// Chat gemeint ist, entscheidet darum die Sichtbarkeit seines Eingabefelds.
// (⌘/Strg+Shift+N reserviert der Browser, eine Seite bekommt es nie.)

import { hotkeyBlocked, takeHotkey } from '../app/pane-focus.js';

export function isNewChatHotkey(event) {
  return (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey
    && (event.key === 'o' || event.key === 'O');
}

/**
 * @param {KeyboardEvent} event
 * @param {object} deps
 * @param {() => HTMLElement|null} deps.input  Eingabefeld des Chats
 * @param {() => boolean} deps.busy            Lauf aktiv — der Plus-Knopf ist dann gesperrt
 * @param {() => Promise} deps.start           neues Gespräch anlegen
 */
export async function handleNewChatHotkey(event, { input, busy, start }) {
  if (!isNewChatHotkey(event) || hotkeyBlocked(event)) return;
  if (!input()?.getClientRects().length) return;
  // Auch ohne Wirkung unterdrücken: sonst öffnet der Browser seine Lesezeichen.
  await takeHotkey(globalThis.window?.__app, event, async () => {
    if (busy()) return;
    await start();
    input()?.focus();
  });
}
