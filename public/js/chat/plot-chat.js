import { makeChatMethods } from './chat-base.js';
import { plotProposalMethods } from './plot-chat-proposals.js';
import { makeChatIdeeProposalMethods } from './chat-idee-proposals.js';
import { makeResearchAskMethods } from './research-chat-ask.js';

// Plot-Chat-Methoden (gespreadet in die plotCard). Agentischer Chat NEBEN dem
// Beat-Board: liest Board, Figuren, Szenen und Text und schlägt Änderungen am
// Board vor, die der User einzeln übernimmt (plot-chat-proposals.js).
// Jeder Provider (agentisch oder klassisch, serverseitig). Deep-Doc: docs/plot-chat.md

/** Zusatz-State der Karte (Sessions/Verlauf/Lauf). */
export function plotChatState() {
  return {
    plotChatOpen: false,
    chatAsideZoom: false, // ⌘/Strg+Shift+Punkt (chat-open-hotkey.js)
    plotChatSessions: [],
    plotChatMessages: [],
    plotChatSessionId: null,
    _hitMsgId: null,           // Treffer der Verlaufssuche: Sprungziel + Hervorhebung (chat-base.js)
    plotChatInput: '',
    plotChatLoading: false,
    plotChatRunningSessionId: null,
    plotChatProgress: 0,
    plotChatStatus: '',
    _plotChatPollTimer: null,
    _plotChatGen: 0,
  };
}

export const plotChatMethods = {
  // togglePlotChat kommt aus makeChatMethods (openProp).
  ...plotProposalMethods,
  // Ideen-Vorschläge (propose_idee → idee_create), Fragment chat-idee-vorschlaege.html.
  ...makeChatIdeeProposalMethods('plot'),
  ...makeResearchAskMethods('plotChatMessages'),

  ...makeChatMethods({
    untitledKey: 'plot.chat.untitled',
    label: 'PlotChat',
    emptyText: () => ['plot.chat.empty'],
    starters: ['plot.chat.starter.spannung', 'plot.chat.starter.mitte', 'plot.chat.starter.payoff'],
    openProp: 'plotChatOpen',
    inputSelector: '.plot-chat-input',
    props: {
      sessions: 'plotChatSessions',
      messages: 'plotChatMessages',
      sessionId: 'plotChatSessionId',
      input: 'plotChatInput',
      loading: 'plotChatLoading',
      runningSessionId: 'plotChatRunningSessionId',
      status: 'plotChatStatus',
      progress: 'plotChatProgress',
      pollTimer: '_plotChatPollTimer',
      gen: '_plotChatGen',
    },
    scrollElId: 'plot-chat-messages',
    activeJobType: 'plot-chat',
    cardFlag: 'showPlotCard',
    canOpen: () => !!Alpine.store('nav').selectedBookId,
    sessionsUrl: () => '/chat/sessions/plot/' + Alpine.store('nav').selectedBookId,
    newSessionUrl: '/chat/session/plot',
    newSessionBody: () => ({ book_id: parseInt(Alpine.store('nav').selectedBookId) }),
    sendUrl: '/jobs/plot-chat',
  }),
};
