// Von aussen zu einer bestimmten Antwort in einem der fünf Chats springen
// (Ideen-Board, Bereich «Aus Chats»). Der Wunsch läuft über cards/card-request.js:
// die Karte ist womöglich noch nicht gemountet. Abgeholt wird er von allen Chats
// an einem Ort (chat-live.js#_take<L>Jump) — beim Öffnen oder per CARD_REQUEST.

import { openOrClaim } from '../app/nav-intent.js';
import { openCardWith, takeCardRequest } from '../cards/card-request.js';

// Chat-Art (chat_sessions.kind) → Job-Typ (= cfg.activeJobType) + Karte.
const CHATS = {
  page:     { job: 'chat',          flag: 'showChatCard',       toggle: 'toggleChatCard' },
  book:     { job: 'book-chat',     flag: 'showBookChatCard',   toggle: 'toggleBookChatCard' },
  research: { job: 'research-chat', flag: 'showRechercheCard',  toggle: 'toggleRechercheCard' },
  plot:     { job: 'plot-chat',     flag: 'showPlotCard',       toggle: 'togglePlotCard' },
  ideen:    { job: 'ideen-chat',    flag: 'showIdeenBoardCard', toggle: 'toggleIdeenBoardCard' },
};

export const chatJumpKey = (jobType) => `chatJump:${jobType}`;

/**
 * @param {{ kind: string, sessionId: number, messageId: number, pageId?: number|null }} target
 *   pageId: Abschnitt des Gesprächs, nur beim Abschnitts-Chat
 * @returns {Promise<boolean>} false = nicht hingekommen (Karte gesperrt, Wechsel abgelehnt)
 */
export async function openChatMessage({ kind, sessionId, messageId, pageId = null }) {
  const root = window.__app;
  const c = CHATS[kind];
  if (!root || !c || !sessionId) return false;
  if (kind === 'page' && String(root.currentPage?.id) !== String(pageId)) {
    await root.gotoPageById(pageId);
    if (String(root.currentPage?.id) !== String(pageId)) return false;
  }
  const key = chatJumpKey(c.job);
  await openCardWith(key, { sessionId, messageId }, () => (kind === 'page' && root[c.flag] ? null : openOrClaim(root, c.flag, () => root[c.toggle]())));
  if (root[c.flag]) return true;
  takeCardRequest(key); // nicht geöffnet: der Wunsch darf nicht später zünden
  return false;
}
