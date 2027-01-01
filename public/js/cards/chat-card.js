// Alpine.data('chatCard') — Sub-Komponente des Seiten-Chats.
// Konversation über die aktuell offene Seite; jede Antwort läuft als Job über
// die Queue (/jobs/chat), die Karte pollt den Job (chat-base.js#startPollLocal).
//
// Eigener State: chatSessions, chatMessages, chatSessionId, chatInput,
//   chatLoading, chatRunningSessionId, chatProgress, chatStatus, _chatPollTimer,
//   _chatTitleTimer, _chatPendingRefresh, chatFlushFailed.
// Geteilt über Alpine.store('pageChat'): die offenen Vorschläge als Inline-
//   Marken der Leseansicht (cards/page-chat-store.js).
// Root behält: showChatCard (Hash-Router), currentPage, originalHtml,
//   saveApplying, lektoratFindings, checkDone, _checkDoneBeforeChat,
//   _loadApplyAndSave, _applyTextReplacement, renameCurrentPage,
//   updatePageView, quickSave, _pullRemoteIntoEditor, _refetchCurrentPage,
//   cancelJob, canEdit, t.

import { trackLayout } from '../usage-layout.js';
import { chatMethods } from '../chat/chat.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { takeCardRequest, CARD_REQUEST } from './card-request.js';
import { EVT } from '../events.js';
import { applyQuoteToInput } from '../editor/aside-hotkeys.js';
import { registerAsideMemory, takeAsideRestore } from '../app/page-view-memory.js';
import { focusMovedDuring } from '../utils/focus-when-visible.js';

export function registerChatCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('chatCard', () => ({
    chatSessions: [],
    chatMessages: [],
    chatSessionId: null,
    chatInput: '',
    chatLoading: false,
    // Session, für die der laufende Job arbeitet (null = kein Lauf).
    // Die Ladeanzeigen hängen daran, nicht an chatLoading — siehe chat-base.js.
    chatRunningSessionId: null,
    chatProgress: 0,
    chatStatus: '',
    _chatPollTimer: null,
    _chatTitleTimer: null,     // verzögerter Historien-Nachzug für den KI-Titel (chat.js#onPollDone)
    _chatGen: 0,               // Generationszähler gegen späte Responses nach Reset (chat-base.js)
    _hitMsgId: null,           // Treffer der Verlaufssuche: Sprungziel + Hervorhebung (chat-base.js)
    _chatPendingRefresh: false,
    _chatSendMode: null,       // Modus der gerade gesendeten Frage: 'logik' | 'folgen' (chat.js#askChatQuick)
    // Flush vor dem Senden gescheitert → der Chat sieht den gespeicherten Stand
    // (Hinweis über dem Eingabefeld, chat.js#onBeforeSend).
    chatFlushFailed: false,
    // «Erneut fragen»: ID der ersetzten offenen Frage während des Sendens (chat.js).
    // onShow ist durchgelaufen: ab dann holt der CARD_REQUEST-Listener einen
    // Session-Wunsch ab, vorher onShow selbst (sonst laden beide parallel).
    _chatShown: false,
    _carriedDraft: '',         // Entwurf über den Abschnittswechsel hinweg (_restoreChatView)
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showChatCard',
        timerKeys: ['_chatPollTimer', '_chatTitleTimer'],
        onShow: async () => {
          // Seiten-Chat verbirgt die Lektorat-Findings, solange er offen ist;
          // app-view/cards.js#_setAside stellt checkDone aus dem Snapshot
          // wieder her, sobald die Leiste den Chat verlaesst. Nur hier: Buch- und Recherche-Chat liegen nicht neben
          // dem Editor und fassen den Lektorat-State nicht an.
          const root = window.__app;
          if (root?.currentPage) {
            root._checkDoneBeforeChat = root.checkDone;
            root.checkDone = false;
          }
          const requested = takeCardRequest(CARD_REQUEST.PAGE_CHAT_SESSION);
          const draft = takeCardRequest(CARD_REQUEST.PAGE_CHAT_DRAFT);
          this._chatShown = true;
          // Zurück/Neuladen: das Gespräch von vorhin, ohne den Fokus zu nehmen.
          const restored = !requested && !draft ? takeAsideRestore('chat') : null;
          let focusMoved = false;
          if (requested) await this._openRequestedChatSession(requested);
          else if (draft) await this.prepareChatDraft(draft);
          else if (restored) await this._restoreChatView(restored);
          else focusMoved = await focusMovedDuring(() => this._onVisibleChat());
          this.$nextTick(() => {
            const ta = this.$el?.querySelector('.chat-input');
            // Nur die zuletzt geöffnete Leiste nimmt den Fokus (auch ideen-card.js).
            if (ta && !restored && !focusMoved && root?.asideSlot === 'chat') ta.focus();
            this._takeChatQuote();
          });
        },
        // book:changed + view:reset reuse resetChat (kein einfaches resetState).
        onBookChanged: () => this.resetChat(),
        onViewReset: () => this.resetChat(),
        // Karte zu → Inline-Marken + Stellen-Hervorhebung weg (page-view.js
        // zeigt Vorschläge nur bei offenem Seiten-Chat).
        onHide: () => {
          this._chatShown = false;
          this.unlocateChatVorschlag();
          window.__app?.updatePageView?.();
        },
        extraListeners: [
          // Abschnittswechsel: bleibt die Leiste offen, bleibt auch der angefangene Text.
          { type: EVT.CHAT_RESET, handler: () => { const draft = this.chatInput; this.resetChat(); this._carriedDraft = draft; } },
          { type: EVT.CARD_REQUEST, handler: (e) => {
            if (!this._chatShown) return;
            if (e.detail?.key === CARD_REQUEST.PAGE_CHAT_SESSION) {
              const id = takeCardRequest(CARD_REQUEST.PAGE_CHAT_SESSION);
              if (id) this._openRequestedChatSession(id);
            } else if (e.detail?.key === CARD_REQUEST.PAGE_CHAT_DRAFT) {
              const text = takeCardRequest(CARD_REQUEST.PAGE_CHAT_DRAFT);
              if (text) this.prepareChatDraft(text);
            } else if (e.detail?.key === CARD_REQUEST.PAGE_CHAT_QUOTE && this._chatShown) {
              this._takeChatQuote();
            }
          } },
        ],
      });
      this._bindChatLive(this._lifecycle.signal);
      this._lifecycle.signal.addEventListener('abort', registerAsideMemory('chat', {
        read: () => ({ sessionId: this.chatSessionId }),
        restore: (view) => this._restoreChatView(view),
      }));
      // Seitenstand gewechselt (Bearbeiten beendet/abgebrochen, gespeichert,
      // Remote-Stand übernommen, Fassung zurückgeholt) → Vorschlags-Zustände
      // neu prüfen: veraltet, wieder offen nach Rückgängig im Editor, …
      this.$watch(() => [window.__app?.originalHtml, window.__app?.editMode], () => {
        if (window.__app?.showChatCard && this.chatMessages.length) this._refreshVorschlagStates();
      });
    },

    destroy() { this._lifecycle?.destroy(); },

    // Gespräch, das beim Verlassen des Abschnitts offen war. Inzwischen gelöscht
    // oder keins gemerkt → wie beim gewöhnlichen Öffnen.
    // `follow`: die Leiste ging mit auf einen anderen Abschnitt (app-view/aside.js).
    // Sein jüngstes Gespräch erscheint; ohne eines entsteht erst beim Senden ein
    // neues, sonst legte jedes Durchblättern leere Gespräche an.
    async _restoreChatView({ sessionId, follow }) {
      const pageId = window.__app?.currentPage?.id;
      const draft = this._carriedDraft;
      this._carriedDraft = '';
      if (follow) {
        trackLayout('chat-follow');
        if (draft && !this.chatInput) this.chatInput = draft;
        await this.loadChatSessions();
        if (window.__app?.currentPage?.id !== pageId || this.chatSessionId) return;
        if (this.chatSessions.length) await this.loadChatSession(this.chatSessions[0].id);
        return;
      }
      // Nicht gegen die Liste prüfen: sie führt leere Gespräche nicht.
      if (sessionId) await Promise.all([this.loadChatSessions(), this.loadChatSession(sessionId)]);
      if (window.__app?.currentPage?.id !== pageId) return;
      if (!this.chatSessionId) await this._onVisibleChat();
    },

    async _openRequestedChatSession(sessionId) {
      await this.loadChatSessions();
      await this.loadChatSession(sessionId);
    },

    // Im Edit-Modus ändert jeder Tastendruck den Stand, ohne dass ein Signal am
    // Root ankommt (Strg+Z inklusive) — geprüft wird, sobald der User zum Chat
    // wechselt, um dort zu handeln.
    onChatPointerEnter() {
      if (window.__app?.editMode && this.chatMessages.length) this._refreshVorschlagStates();
    },

    // Markierung aus dem Text (⌘/Strg+Shift+1, editor/aside-hotkeys.js) als
    // Zitat ins Eingabefeld des laufenden Gesprächs — gesendet wird nichts.
    _takeChatQuote() {
      const text = takeCardRequest(CARD_REQUEST.PAGE_CHAT_QUOTE);
      if (text) applyQuoteToInput(this, 'chatInput', this.$el?.querySelector('.chat-input'), text);
    },

    ...chatMethods,
  }));
}
