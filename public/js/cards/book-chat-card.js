// Alpine.data('bookChatCard') — Sub-Komponente des Buch-Chats.
// Freie Konversation über das gesamte Buch (Agent mit Tool-Use).
//
// Eigener State: bookChatSessions, bookChatMessages, bookChatSessionId,
//   bookChatInput, bookChatLoading, bookChatRunningSessionId,
//   bookChatProgress, bookChatStatus,
//   _bookChatPollTimer.
// Root behält: showBookChatCard (Hash-Router), selectedBookId,
//   selectedBookName, t.

import { bookChatMethods } from '../chat/book-chat.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { takeCardRequest, CARD_REQUEST } from './card-request.js';
import { EVT } from '../events.js';

export function registerBookChatCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('bookChatCard', () => ({
    bookChatSessions: [],
    bookChatMessages: [],
    bookChatSessionId: null,
    bookChatInput: '',
    bookChatLoading: false,
    // Session, für die der laufende Job arbeitet (null = kein Lauf).
    bookChatRunningSessionId: null,
    bookChatProgress: 0,
    bookChatStatus: '',
    _bookChatPollTimer: null,
    _bookChatGen: 0,           // Generationszähler gegen späte Responses nach Reset (chat-base.js)
    _hitMsgId: null,           // Treffer der Verlaufssuche: Sprungziel + Hervorhebung (chat-base.js)
    // «Frage erneut stellen»: Modus und abgelöste Antwort für genau diesen Send (sendExtra).
    _bookChatSendMode: null,
    _bookChatSupersedes: null,
    // onShow ist durchgelaufen: ab dann holt der CARD_REQUEST-Listener einen
    // Entwurf ab, vorher onShow selbst (sonst laden beide parallel).
    _bookChatShown: false,
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showBookChatCard',
        timerKeys: ['_bookChatPollTimer'],
        onShow: async () => {
          const draft = takeCardRequest(CARD_REQUEST.BOOK_CHAT_DRAFT);
          this._bookChatShown = true;
          if (draft) return this.prepareBookChatDraft(draft);
          await this._onVisibleBookChat();
          this.$nextTick(() => {
            const ta = this.$el?.querySelector('.chat-input');
            if (ta) ta.focus();
          });
        },
        // Karte offen (Zurück/Vorwärts, Job-Sprung in ein anderes Buch): die
        // Gespräche des neuen Buchs laden, ein Einblenden kommt nicht mehr.
        onBookChanged: () => {
          this.resetBookChat();
          if (window.__app.showBookChatCard && Alpine.store('nav').selectedBookId) return this._onVisibleBookChat();
        },
        onViewReset: () => this.resetBookChat(),
        onHide: () => { this._bookChatShown = false; },
        extraListeners: [
          { type: EVT.BOOK_CHAT_RESET, handler: () => this.resetBookChat() },
          { type: EVT.CARD_REQUEST, handler: (e) => {
            if (e.detail?.key !== CARD_REQUEST.BOOK_CHAT_DRAFT || !this._bookChatShown) return;
            const text = takeCardRequest(CARD_REQUEST.BOOK_CHAT_DRAFT);
            if (text) this.prepareBookChatDraft(text);
          } },
        ],
      });
      this._bindBookChatLive(this._lifecycle.signal);
    },

    destroy() { this._lifecycle?.destroy(); },

    ...bookChatMethods,
  }));
}
