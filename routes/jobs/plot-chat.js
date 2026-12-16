'use strict';
// Plot-Chat (Panel in der Plot-Werkstatt, kind='plot'). Entwickelt das Beat-Board
// im Gespräch und gibt Board-Änderungen als Vorschläge ab. Vorschläge landen in
// context_info.proposals und werden NICHT geschrieben — der User übernimmt jeden
// einzeln (Frontend: public/js/chat/plot-chat-proposals.js).
//
// Jeder Provider: mit Werkzeug-Protokoll agentisch (Lese-Werkzeuge des Buch-Chats
// + propose_*), sonst klassisch in einem JSON-Call. Beide Pfade, die Weiche und
// der Laufzeit-Rückfall kommen aus makeProposalChatJob (proposal-chat.js); hier
// stehen nur Board-Kontext und Prompt-Bausteine.
// Deep-Doc: docs/plot-chat.md

const { getBookSettings } = require('../../db/schema');
const { getPrompts, loadOrderedBookContents } = require('./shared');
const { makeProposalChatJob } = require('./proposal-chat');
const { loadHandlungsverlauf } = require('../../lib/handlungsverlauf');
const { splitOutlineBudget } = require('./proposal-chat-shared');
const { executePlotChatTool, PROPOSE_TOOLS } = require('./plot-chat-tools');
const {
  loadBoardState, fitBoardOutline, figurenOutline, katalogOutline, katalogTrimmed, sessionPlotProposalMemory,
} = require('./plot-chat-context');

/**
 * Kontext beider Pfade: Board-Stand, Prompt-Bausteine (Board-Gliederung aufs
 * Budget gekürzt, Figurenliste, Schauplätze + Motive, Gedächtnis früherer Vorschläge, Buch-Kontext,
 * klassisch der Handlungsverlauf aus den Inhaltsangaben) und die Felder,
 * die die Vorschlags-Handler im ctx brauchen. Kapitel nur über die
 * Content-Store-Facade, inkl. ausgeschlossener (ein Beat darf darauf zeigen).
 */
async function plotChatContext(session, userEmail, { outlineBudgetChars = Infinity, classic = false } = {}) {
  const { buildPlotProposalMemoryBlock, getResearchPromptContext, ideenMarker } = await getPrompts(userEmail);
  const { chaptersFlat, pages } = await loadOrderedBookContents(session.book_id, { includeExcluded: true });
  const chapterNames = new Map((chaptersFlat || []).map(c => [c.id, c.path || c.name]));
  const state = loadBoardState(session.book_id, userEmail, chapterNames);
  const settings = getBookSettings(session.book_id, userEmail);
  // Board und Figurenliste teilen sich das Vorspann-Budget.
  const { first: board, second: figuren } = splitOutlineBudget(outlineBudgetChars,
    (b) => figurenOutline(state, { budgetChars: b }),
    (b) => fitBoardOutline(state, { ideenMarker, budgetChars: b }));
  return {
    state,
    bookContext: getResearchPromptContext(`${settings.language || 'de'}-${settings.region || 'CH'}`, {
      buchtyp: settings.buchtyp || null,
      buchKontext: settings.buch_kontext || null,
      hauptland: settings.schauplatz_land || null,
    }),
    board,
    figurenOutline: figuren,
    figurenTrimmed: figuren !== figurenOutline(state),
    katalogOutline: katalogOutline(state),
    katalogTrimmed: katalogTrimmed(state),
    proposalMemory: buildPlotProposalMemoryBlock(sessionPlotProposalMemory(session.id, state)),
    // Klassisch (ohne list_chapters): der Handlungsverlauf aus den Inhaltsangaben
    // ist die einzige Gesamtsicht aufs Manuskript neben den Textpassagen.
    // Eigener Deckel (⅔ des Vorspann-Budgets), Kürzung im Prompt-Baustein.
    ...(classic ? {
      handlungsverlauf: await loadHandlungsverlauf(session.book_id).catch(() => null),
      verlaufMaxChars: Number.isFinite(outlineBudgetChars) ? Math.floor(outlineBudgetChars * 2 / 3) : 8000,
    } : {}),
    toolCtx: {
      bookId: session.book_id, sessionId: session.id, userEmail,
      chapterNames, _board: state,
      // Anker für propose_idee (Abschnitte des Buchs, Content-Store-Facade).
      pageById: new Map((pages || []).map(p => [p.id, { name: p.name || p.page_name || '' }])),
    },
  };
}

const plotChat = makeProposalChatJob({
  kind: 'plot',
  label: 'Plot-Chat',
  maxIterSettingKey: 'jobs.plot_chat.max_tool_iter',
  effortSettingKey: 'ai.claude.effort.plotchat',
  proposalsOnlyMarker: '__i18n:plot.chat.proposalsOnly__',
  proposalsCutMarker: '__i18n:plot.chat.proposalsCut__',
  prompts: (p) => ({
    buildSystemPrompt: p.buildPlotChatSystemPrompt,
    schemaClassic: p.SCHEMA_PLOT_CHAT_CLASSIC,
    proposeTools: p.PLOT_CHAT_PROPOSE_TOOLS,
    forceFinalInstruction: p.PLOT_CHAT_FORCE_FINAL_INSTRUCTION,
  }),
  loadContext: plotChatContext,
  promptParts: (base) => ({
    bookContext: base.bookContext,
    boardOutline: base.board.text,
    boardTrimmed: base.board.trimmed,
    // Akte (nur thread_id) für die Reihenfolge-Regel (prompts/plot/board.js#_reihenfolgeRegel).
    boardActs: base.state.acts.map(a => ({ thread_id: a.thread_id ?? null })),
    figurenOutline: base.figurenOutline,
    figurenTrimmed: base.figurenTrimmed,
    katalogOutline: base.katalogOutline,
    katalogTrimmed: base.katalogTrimmed,
    proposalMemory: base.proposalMemory,
    handlungsverlauf: base.handlungsverlauf || null,
    verlaufMaxChars: base.verlaufMaxChars,
  }),
  stateSummary: (s) => `Board ${s.acts.length} Akte/${s.beats.length} Beats/${s.threads.length} Stränge`,
  // Das Board steht im Vorspann; get_plot_board nur, wenn es dort gekürzt ist
  // (Beschreibungen gestutzt oder Beats weggelassen) — der Board-Stand ändert sich
  // im Lauf nicht, Vorschläge schreiben nichts.
  withholdReadTools: (base) => (base.board.trimmed ? [] : ['get_plot_board']),
  executeTool: executePlotChatTool,
  proposeToolNames: PROPOSE_TOOLS,
  classicFallbackNote: 'nur Board/Figuren',
});

module.exports = {
  runPlotChatJob: plotChat.runAgent,
  runPlotChatJobClassic: plotChat.runClassic,
  runPlotChatJobDispatch: plotChat.runDispatch,
  plotChatUsesTools: plotChat.usesTools,
  collectClassicProposals: plotChat.collectClassicProposals,
  _proposalsOnlyFallback: plotChat.proposalsOnlyFallback,
  plotChatContext,
};
