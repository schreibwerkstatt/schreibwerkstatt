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
const { getMeta: getPublicationMeta } = require('../../db/book-publication');
const { bookChars } = require('../../db/expose');
const { getPrompts, loadOrderedBookContents, bookResearchContext } = require('./shared');
const { makeProposalChatJob } = require('./proposal-chat');
const { loadHandlungsverlauf } = require('../../lib/handlungsverlauf');
const { listBoardIdeen } = require('../../db/ideen');
const { gliederungState, gliederungOutline } = require('./gliederung-outline');
const { openIdeenOutline } = require('./plot-chat-ideen');
const { splitOutlineBudget } = require('./proposal-chat-shared');
const { executePlotChatTool, PROPOSE_TOOLS } = require('./plot-chat-tools');
const {
  loadBoardState, fitBoardOutline, figurenOutline, katalogOutline, katalogTrimmed, sessionPlotProposalMemory, earlierPlotDiscards,
} = require('./plot-chat-context');

/**
 * Buchrahmen und Werkstand für den Prompt (prompts/plot-handwerk.js): woran sich
 * «passend» bei diesem Buch misst. Publikationsfelder werden an ihrem Ort gelesen
 * (book_publication, Reihe aus book_series über getMeta).
 */
function plotBuchrahmen(p, bookId, settings) {
  const s = settings || {};
  const pub = getPublicationMeta(bookId) || {};
  return {
    buchrahmen: {
      genreSchwerpunkt: p.getBuchtypReviewSchwerpunkt(`${s.language || 'de'}-${s.region || 'CH'}`, s.buchtyp || null),
      zielgruppe: pub.zielgruppe || '',
      klappentext: pub.description || '',
      vergleichstitel: pub.vergleichstitel || '',
      reihe: pub.series || '',
      reihenBand: pub.series_index || '',
      abgeschlossen: !!s.is_finished,
    },
    werkstand: s.is_finished ? null : {
      zeichen: bookChars(bookId), zielZeichen: s.goal_target_chars, termin: s.goal_deadline || '',
    },
  };
}

// Offene Ideen: Anteil des Vorspann-Budgets, mindestens so viel.
const IDEEN_MIN_CHARS = 1500;

/**
 * Kontext beider Pfade: Board-Stand, Prompt-Bausteine (Board-Gliederung aufs
 * Budget gekürzt, Figurenliste, Schauplätze + Motive, Gedächtnis früherer Vorschläge, Buch-Kontext,
 * die offenen Ideen des Autors, agentisch die Gliederung mit Inhaltsangaben,
 * klassisch der Handlungsverlauf daraus) und die Felder,
 * die die Vorschlags-Handler im ctx brauchen. Kapitel nur über die
 * Content-Store-Facade, inkl. ausgeschlossener (ein Beat darf darauf zeigen).
 */
async function plotChatContext(session, userEmail, { outlineBudgetChars = Infinity, classic = false } = {}) {
  const p = await getPrompts(userEmail);
  const { buildPlotProposalMemoryBlock, buildEarlierDiscardedBlock, ideenMarker, beatAnchorMarker } = p;
  const tree = await loadOrderedBookContents(session.book_id, { includeExcluded: true });
  const { chaptersFlat, pages } = tree;
  const chapterNames = new Map((chaptersFlat || []).map(c => [c.id, c.path || c.name]));
  const state = loadBoardState(session.book_id, userEmail, chapterNames);
  const settings = getBookSettings(session.book_id, userEmail);
  // Board und Figurenliste teilen sich das Vorspann-Budget.
  const { first: board, second: figuren } = splitOutlineBudget(outlineBudgetChars,
    (b) => figurenOutline(state, { budgetChars: b }),
    (b) => fitBoardOutline(state, { ideenMarker, textMarker: beatAnchorMarker, budgetChars: b }));
  const finite = Number.isFinite(outlineBudgetChars);
  const ideen = listBoardIdeen(session.book_id, userEmail);
  const offeneIdeen = openIdeenOutline(ideen, { budgetChars: finite ? Math.max(IDEEN_MIN_CHARS, Math.floor(outlineBudgetChars / 6)) : Infinity });
  // Überblick übers Manuskript, eigener Deckel neben Board und Figuren.
  const verlaufMaxChars = finite ? Math.floor(outlineBudgetChars * 2 / 3) : null;
  return {
    state,
    offeneIdeen,
    bookContext: bookResearchContext(p, settings),
    ...plotBuchrahmen(p, session.book_id, settings),
    board,
    figurenOutline: figuren,
    figurenTrimmed: figuren !== figurenOutline(state),
    katalogOutline: katalogOutline(state),
    katalogTrimmed: katalogTrimmed(state),
    proposalMemory: [
      buildPlotProposalMemoryBlock(sessionPlotProposalMemory(session.id, state)),
      buildEarlierDiscardedBlock(earlierPlotDiscards(session, userEmail)),
    ].filter(Boolean).join('\n\n'),
    // Agentisch die Gliederung mit Kennungen und Inhaltsangaben: Kapitel-ids für
    // Vorschläge und Lese-Aufrufe, und was wo schon geschieht, ohne eigene Runde.
    // Klassisch der Handlungsverlauf (gleiche Angaben ohne ids, Kürzung im
    // Prompt-Baustein; proposal-chat.js kürzt ihn weiter, wenn der Prompt nicht passt).
    ...(classic ? {
      handlungsverlauf: await loadHandlungsverlauf(session.book_id).catch(() => null),
      verlaufMaxChars: verlaufMaxChars ?? 8000,
    } : { gliederungOutline: gliederungOutline(gliederungState(session.book_id, tree), { budgetChars: verlaufMaxChars ?? Infinity }) }),
    toolCtx: {
      bookId: session.book_id, sessionId: session.id, userEmail,
      chapterNames, _board: state, ideen,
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
    buchrahmen: base.buchrahmen,
    werkstand: base.werkstand,
    boardOutline: base.board.text,
    boardTrimmed: base.board.trimmed,
    // Akte (nur thread_id) für die Reihenfolge-Regel (prompts/plot/board.js#_reihenfolgeRegel).
    boardActs: base.state.acts.map(a => ({ thread_id: a.thread_id ?? null })),
    figurenOutline: base.figurenOutline,
    figurenTrimmed: base.figurenTrimmed,
    katalogOutline: base.katalogOutline,
    katalogTrimmed: base.katalogTrimmed,
    proposalMemory: base.proposalMemory,
    ideenOutline: base.offeneIdeen.text,
    ideenTrimmed: base.offeneIdeen.trimmed,
    gliederungOutline: base.gliederungOutline || '',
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
