import { makeChatMethods } from './chat-base.js';
import { noteChatUsed } from '../cards/hints-store.js';
import { ideenProposalMethods } from './ideen-chat-proposals.js';
import { makeResearchAskMethods } from './research-chat-ask.js';
import { IDEEN_CHECK_MIN, openAnchoredIdeenCount } from '../book/ideen-shared.js';

// Ideen-Chat-Methoden (gespreadet in die ideenBoardCard). Agentischer Chat NEBEN
// dem Ideen-Board: prüft Pendenzen gegen den Text, sucht Buch-Ideen einen Ort,
// räumt Dubletten auf und schlägt Verknüpfungen vor — jeder Vorschlag wird
// einzeln übernommen (ideen-chat-proposals.js).
// Jeder Provider (agentisch oder klassisch, serverseitig). Deep-Doc: docs/ideen-chat.md

/** Zusatz-State der Karte (Sessions/Verlauf/Lauf). */
export function ideenChatState() {
  return {
    ideenChatOpen: false,
    chatPanelZoom: false, // ⌘/Strg+Shift+Punkt (chat-open-hotkey.js)
    ideenChatSessions: [],
    ideenChatMessages: [],
    ideenChatSessionId: null,
    _hitMsgId: null,           // Treffer der Verlaufssuche: Sprungziel + Hervorhebung (chat-base.js)
    ideenChatInput: '',
    ideenChatLoading: false,
    ideenChatRunningSessionId: null,
    ideenChatProgress: 0,
    ideenChatStatus: '',
    _ideenChatPollTimer: null,
    _ideenChatGen: 0,
  };
}

export const ideenChatMethods = {
  // toggleIdeenChat kommt aus makeChatMethods (openProp).

  // Auftrag per Key abschicken (Feature-Tipp unten; die Beispielfragen im leeren
  // Panel laufen über chat-empty.html); ein Entwurf im Eingabefeld bleibt stehen.
  async askIdeenChat(key) {
    if (this.ideenChatLoading) return;
    await this.sendIdeenChatText(window.__app.t(key));
  },

  // Feature-Tipp «Was ist schon erledigt?» (ideen-board.html): Panel öffnen und
  // den Erledigt-Check in einem neuen Gespräch starten. Läuft schon ein Lauf
  // (die Karte sendet nur einen zur Zeit), liegt die Frage in einem neuen
  // Gespräch im Eingabefeld bereit, statt dass der Klick verpufft.
  async startIdeenErledigtCheck() {
    if (!this.ideenChatOpen) await this.toggleIdeenChat();
    const key = 'ideenBoard.chat.starter.erledigt';
    if (this.ideenChatLoading) { await this.prepareIdeenChatDraft(window.__app.t(key)); return; }
    await this.startNewIdeenChatSession();
    await this.askIdeenChat(key);
  },

  // Tipp nur, wenn genug offene Ideen an Abschnitten/Kapiteln hängen.
  ideenCheckTipDue() {
    return !this.ideenChatOpen && openAnchoredIdeenCount(this.ideen) >= IDEEN_CHECK_MIN;
  },

  ...ideenProposalMethods,
  ...makeResearchAskMethods('ideenChatMessages'),

  ...makeChatMethods({
    untitledKey: 'ideenBoard.chat.untitled',
    label: 'IdeenChat',
    emptyText: () => ['ideenBoard.chat.empty'],
    starters: ['ideenBoard.chat.starter.erledigt', 'ideenBoard.chat.starter.orte', 'ideenBoard.chat.starter.dubletten', 'ideenBoard.chat.starter.alt'],
    openProp: 'ideenChatOpen',
    inputSelector: '.ideen-chat-input',
    props: {
      sessions: 'ideenChatSessions',
      messages: 'ideenChatMessages',
      sessionId: 'ideenChatSessionId',
      input: 'ideenChatInput',
      loading: 'ideenChatLoading',
      runningSessionId: 'ideenChatRunningSessionId',
      status: 'ideenChatStatus',
      progress: 'ideenChatProgress',
      pollTimer: '_ideenChatPollTimer',
      gen: '_ideenChatGen',
    },
    scrollElId: 'ideen-chat-messages',
    activeJobType: 'ideen-chat',
    // Die Liste führt nur Gespräche mit Nachrichten — Tipps dafür entfallen dann.
    onSessionsChanged: noteChatUsed('ideen', 'ideenChatSessions'),
    cardFlag: 'showIdeenBoardCard',
    canOpen: () => !!Alpine.store('nav').selectedBookId,
    sessionsUrl: () => '/chat/sessions/ideen/' + Alpine.store('nav').selectedBookId,
    newSessionUrl: '/chat/session/ideen',
    newSessionBody: () => ({ book_id: parseInt(Alpine.store('nav').selectedBookId) }),
    sendUrl: '/jobs/ideen-chat',
  }),
};
