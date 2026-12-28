// Schnittstelle „Im Recherche-Chat fragen" — andere Oberflächen (z.B. der
// Buch-, Plot- und Ideen-Chat) übergeben eine vorbelegte Frage an den Recherche-Chat:
//
//   window.dispatchEvent(new CustomEvent(EVT.RESEARCH_CHAT_ASK, {   // 'research-chat:ask'
//     detail: { bookId, question },
//   }));
//
// Wirkung: Recherche-Karte öffnen (Registry-Toggle `toggleRechercheCard`), Chat-
// Panel aufklappen, eine **neue Session** anlegen und deren Eingabefeld mit
// `question` vorbelegen (Muster `prepare<L>Draft`, chat-draft.js). Es wird NICHT
// automatisch gesendet — der User prüft/ergänzt die Frage und schickt sie selbst
// ab (Web-Suchen kosten). Ein `bookId` eines anderen als des offenen Buchs wird
// ignoriert; ohne nutzbaren Recherche-Chat (`researchChat.enabled` false, Gate) ebenso.
//
// Event-Name: EVT.RESEARCH_CHAT_ASK (public/js/events.js).
// Die Karte ist lazy (Partial wird erst beim Öffnen geladen) — darum hält dieses
// Modul die Frage als „pending", bis die Karte sie abholt: sofort, wenn sie schon
// lebt (Event `research-chat:ask-pending`), sonst in ihrem init().
// Doku: docs/recherche-chat.md („Vorbelegte Frage aus anderen Oberflächen").

import { EVT } from '../events.js';

// Event-Namen leben in der Registry (events.js); hier nur Aliase für Importeure.
export const RESEARCH_CHAT_ASK = EVT.RESEARCH_CHAT_ASK;
export const RESEARCH_CHAT_ASK_PENDING = EVT.RESEARCH_CHAT_ASK_PENDING;
const QUESTION_MAX = 4000;

let _pending = null;

/** Wartende Frage abholen (einmalig). Sie gehört zu dem Buch, das beim Fragen
 *  offen war: ist inzwischen ein anderes offen, verfällt sie, statt im Chat eines
 *  fremden Buchs zu landen. */
export function takePendingResearchAsk(bookId) {
  const p = _pending;
  _pending = null;
  if (!p || String(p.bookId) !== String(bookId)) return null;
  return p;
}

function _onAsk(e) {
  const app = window.__app;
  const nav = window.Alpine?.store('nav');
  const question = String(e?.detail?.question || '').trim().slice(0, QUESTION_MAX);
  if (!question || !app || !nav?.selectedBookId) return;
  const bookId = e.detail?.bookId;
  if (bookId != null && String(bookId) !== String(nav.selectedBookId)) return;
  if (!window.Alpine.store('config')?.researchChatEnabled) return;
  _pending = { question, bookId: nav.selectedBookId };
  // Karte öffnen, falls zu (der Registry-Toggle lädt das Partial nach). Ist sie
  // offen, kein Toggle — `onReclick: 'refresh'` würde das Board neu laden.
  if (!app.showRechercheCard && typeof app.toggleRechercheCard === 'function') app.toggleRechercheCard();
  window.dispatchEvent(new CustomEvent(RESEARCH_CHAT_ASK_PENDING));
}

/**
 * Knopf «Im Recherche-Chat fragen» unter einer Antwort mit `recherche_hinweis`
 * (Fragment chat-research-hint.html) — für Buch-, Plot- und Ideen-Chat. Übergeben wird
 * die vom Modell vorgeschlagene Frage, sonst die User-Frage vor dieser Antwort.
 * Kein eigenes Öffnen der Karte: das macht der Empfänger oben.
 * @param {string} messagesProp  State-Feld mit den Nachrichten des Chats
 */
export function makeResearchAskMethods(messagesProp) {
  return {
    askInResearchChat(msgIdx) {
      const list = this[messagesProp] || [];
      const bookId = parseInt(window.Alpine.store('nav').selectedBookId, 10);
      const proposed = String(list[msgIdx]?.context_info?.recherche_frage || '').trim();
      const question = proposed
        || String(list.slice(0, msgIdx).findLast(m => m?.role === 'user')?.content || '').trim();
      if (!bookId || !question) return;
      window.dispatchEvent(new CustomEvent(EVT.RESEARCH_CHAT_ASK, { detail: { question, bookId } }));
    },
  };
}

let _installed = false;
/** Einmalig beim Registrieren der Recherche-Karte (Boot) aufrufen. */
export function installResearchChatAskBridge() {
  if (_installed || typeof window === 'undefined') return;
  _installed = true;
  window.addEventListener(RESEARCH_CHAT_ASK, _onAsk);
}
