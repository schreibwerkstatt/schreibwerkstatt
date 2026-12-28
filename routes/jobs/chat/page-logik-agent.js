'use strict';
// «Logik prüfen» / «Folgen prüfen» im Abschnitts-Chat: agentischer Lauf, der den
// Abschnitt mit den Lese-Werkzeugen des Katalogs gegen den AKTUELLEN Text des Buchs
// hält. Schleife und Persistenz: ../agentic-chat/loop.js; Prompt:
// public/js/prompts/page-logik.js; Befund-Werkzeug: ./page-logik-befunde.js.
// Auswahl des Pfads: ./page-chat-mode.js. Doku: docs/chats.md.
//
// Kein klassischer Rückfall: ohne Werkzeuge sähe der Lauf vom Buch nur ein paar
// Passagen und könnte «stimmig» nicht verantworten.

const { resolveProvider, providerClass, providerSupportsTools } = require('../../../lib/ai');
const { getPrompts, getBookPrompts, getFiguren, readSections, i18nError } = require('../shared');
const { getSessionWithBookName, setOpeningPageText } = require('../../../db/chat-sessions');
const { getBookRole, hasMinRole } = require('../../../db/book-access');
const { summaryMap } = require('../../../db/page-summaries');
const contentStore = require('../../../lib/content-store');
const { buildHandlungsverlauf } = require('../../../lib/handlungsverlauf');
const { swissSpellingForBook } = require('../../../lib/swiss-spelling-book');
const { executeTool } = require('../chat-tools');
const { prepareChatTools } = require('../chat-tools/select');
const { makeAgenticChatJob, recordFinalAnswer } = require('../agentic-chat');
const { maxToolIterFor, agentLimits } = require('../agentic-chat/limits');
const { dbIdeeAnchors } = require('../idee-create-proposal');
const { pageQuoteHaystack } = require('../ideen-chat-tools');
const { proposalsOnlyFallback, cleanProposalInput } = require('../proposal-chat-shared');
const { pageChatBudget, computePageChangeHunks } = require('./page-chat-context');
const { chapterFiguren } = require('./page-chat-figuren');
const { requestedPageChatMode } = require('./page-chat-mode');
const { proposeWiderspruch, offeneBefundIdeen, WIDERSPRUCH_TOOL } = require('./page-logik-befunde');
const { figurenBlockChars, _parseChatResponse } = require('./shared');

// Werkzeuge des Buch-Chats, die zur Logik nichts beitragen — jede Beschreibung
// kostet in jeder Runde Tokens und lenkt vom Suchen ab.
const WITHHELD_TOOLS = [
  'find_repetitions', 'list_redundancies', 'get_reviews', 'get_lektorat', 'get_stil_metrics', 'get_edit_status',
  'get_book_settings', 'get_motifs', 'get_plot_board', 'list_werkstatt_drafts', 'list_songs', 'list_sources',
  'list_revisions', 'search_chat_history', 'generate_image',
];
const FIGUREN_MAX_CHARS = 24000;
// Der Handlungsverlauf ist die Karte des Buchs (welcher Abschnitt, welche id).
const VERLAUF_MAX_CHARS = 48000;
const CHANGE_MAX_CHARS = 12000;
// Direkt vorhergehende Abschnitte im Volltext: von sich aus las der Lauf nicht einmal
// sie, sondern suchte nur nach Namen und Gegenständen. Zusammen höchstens dieser
// Anteil am Input-Budget (jede Runde trägt sie mit), nie gekürzt.
const DAVOR_COUNT = 2;
const DAVOR_SHARE = 0.15;
const SUCH_TOOLS = new Set(['search_passages', 'search_similar']);
const ONLY_FINDINGS_MARKER = '__i18n:chat.logik.onlyFindings__';

async function _loadSection(session, userEmail, logger) {
  try {
    const { sections: [sec] } = await readSections(session.book_id, {
      pageIds: [session.page_id], userEmail, keepHtml: true, withCompare: true,
    });
    if (sec) return sec;
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    logger.warn(`Abschnitt konnte nicht geladen werden: ${e.message}`);
  }
  throw i18nError('job.error.pageChatLoadFailed');
}

// Gliederung + Inhaltsangaben. Non-fatal: ohne sie sucht der Lauf ohne Karte.
async function _loadVerlauf(session, logger) {
  try {
    const outline = await contentStore.bookOutline(session.book_id);
    const node = outline.find(n => n.type === 'page' && n.id === session.page_id);
    return {
      outline,
      verlauf: buildHandlungsverlauf(outline, summaryMap(session.book_id)),
      chapterPath: node ? contentStore.formatChapterPath(node.path) : '',
    };
  } catch (e) {
    logger.warn(`Handlungsverlauf nicht geladen (${e.message}) – Logik-Prüfung ohne Buchkarte.`);
    return { outline: [], verlauf: null, chapterPath: '' };
  }
}

// Die nächstgelegenen Abschnitte davor, in Lesereihenfolge. Non-fatal.
async function _loadDavor(session, outline, { userEmail, maxChars, logger }) {
  const ids = outline.filter(n => n.type === 'page').map(n => n.id);
  const i = ids.indexOf(session.page_id);
  const pageIds = i > 0 ? ids.slice(Math.max(0, i - DAVOR_COUNT), i) : [];
  if (!pageIds.length) return [];
  try {
    const { sections } = await readSections(session.book_id, { pageIds, outline, userEmail });
    const byId = new Map(sections.map(s => [s.id, s]));
    const out = [];
    let used = 0;
    for (const id of pageIds.reverse()) {
      const s = byId.get(id);
      if (!s?.text.trim()) continue;
      if (used + s.text.length > maxChars) break;
      used += s.text.length;
      out.unshift({ id, title: s.title, text: s.text });
    }
    return out;
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    logger.warn(`Vorhergehende Abschnitte nicht geladen: ${e.message}`);
    return [];
  }
}

// Was der Lauf wirklich vor sich hatte, zählt der Server — nicht die Antwort des
// Modells. Ein Abschnitt gilt als gelesen, wenn sein Text ganz geliefert wurde
// (Fenster von get_pages/get_chapter_text lückenlos ab dem Anfang).
function _recordUmfang(name, out, ctx) {
  if (out?.error) return;
  if (SUCH_TOOLS.has(name)) ctx.umfang.suchen++;
  if (!Array.isArray(out?.pages)) return;
  for (const p of out.pages) {
    if (typeof p?.text !== 'string' || p.page_id === ctx.pageId) continue;
    const bis = ctx.umfang.bis.get(p.page_id) || 0;
    // +1: zwischen zwei Fenstern liegt der Leerraum der Schnittstelle.
    if ((p.offset || 0) > bis + 1) continue;
    const end = p.truncated ? (p.offset || 0) + p.text.length : p.page_chars;
    ctx.umfang.bis.set(p.page_id, Math.max(bis, end));
    if (!p.truncated) ctx.umfang.gelesen.set(p.page_id, p.page_name);
  }
}

function _umfangInfo({ gelesen, suchen, abschnitte }) {
  return {
    gelesen: [...gelesen].map(([page_id, page_name]) => ({ page_id, page_name })),
    suchen, uebrige: Math.max(0, abschnitte - gelesen.size),
  };
}

async function _prepare({ session, userEmail, provider, aiCfg, logger, jobSignal, userMsgId, history }) {
  const prompts = await getPrompts(userEmail);
  const mode = requestedPageChatMode(userMsgId) || 'logik';
  const sec = await _loadSection(session, userEmail, logger);
  const { pageMax } = pageChatBudget(aiCfg);
  if (sec.text.length > pageMax) throw i18nError('job.error.pageChatPageTooLarge', { chars: sec.text.length, max: pageMax });

  // Ausgangsstand wie im klassischen Pfad (./page-chat.js): die erste Runde setzt
  // ihn, spätere messen die Änderungen dagegen.
  let change = '';
  if (!history.length) setOpeningPageText(session.id, sec.compare);
  else if (mode === 'folgen') {
    change = prompts.formatPageChange(computePageChangeHunks(session.opening_page_text, sec.compare, { maxChars: CHANGE_MAX_CHARS }));
  }
  if (mode === 'folgen' && !change) logger.info('Folgen prüfen: keine Änderung seit Gesprächsbeginn – ganzer Abschnitt.');

  const role = getBookRole(session.book_id, userEmail);
  const ideenAllowed = !role || hasMinRole(role, 'editor');
  // Deckel des Buch-Chats: gleiche Schleife, gleiche Werkzeuge, gleiche Kosten.
  const maxToolIter = maxToolIterFor('jobs.book_chat.max_tool_iter', 6, provider, userEmail);
  const limits = agentLimits(maxToolIter, aiCfg);
  const toolCtx = { bookId: session.book_id, sessionId: session.id, userEmail, logger };
  const { tools, toolNames, toolSet, offeredTools } = prepareChatTools({
    chat: 'book', prompts, provider, userEmail, ctx: toolCtx, withhold: WITHHELD_TOOLS,
    outputTools: prompts.pageLogikOutputTools({ ideen: ideenAllowed }),
  });
  const { figuren } = chapterFiguren((chId) => getFiguren(session.book_id, userEmail, chId), sec.chapterId ?? null);
  const { outline, verlauf, chapterPath } = await _loadVerlauf(session, logger);
  const davor = await _loadDavor(session, outline, {
    userEmail, logger, maxChars: Math.floor((aiCfg.inputBudgetChars || 0) * DAVOR_SHARE),
  });
  const { SYSTEM_CHAT } = await getBookPrompts(session.book_id, userEmail);
  const systemPrompt = prompts.buildPageLogikSystemPrompt({
    bookName: session.book_name || '', system: SYSTEM_CHAT, toolNames, maxToolIter, ideen: ideenAllowed,
    figuren, figurenMaxChars: Math.min(figurenBlockChars(aiCfg), FIGUREN_MAX_CHARS),
    handlungsverlauf: verlauf, pageId: session.page_id,
    verlaufMaxChars: Math.min(VERLAUF_MAX_CHARS, Math.floor((aiCfg.inputBudgetChars || 0) * 0.15)),
  });
  logger.info(`Logik-Prüfung (${mode}) «${sec.title || '-'}» page=${session.page_id}: Abschnitt ${sec.text.length} Zeichen, Änderungen ${change.length}, davor ${davor.map(d => d.text.length).join('+') || 0}, `
    + `System ${systemPrompt[0].text.length}, ${tools.length} Werkzeuge (${toolSet}), max ${maxToolIter} Iterationen, Provider=${provider}/${providerClass(provider, { userEmail })}.`);

  return {
    systemPrompt, tools, maxToolIter,
    tokenBudget: aiCfg.inputBudgetTokens,
    ...limits,
    userPreamble: prompts.buildPageLogikPreamble({
      mode, pageId: session.page_id, pageName: sec.title, chapterPath, text: sec.text, change, davor,
    }),
    cacheHistory: true,
    forceFinalInstruction: prompts.PAGE_LOGIK_FORCE_FINAL_INSTRUCTION,
    collectTools: [WIDERSPRUCH_TOOL],
    ctx: {
      ...toolCtx, jobSignal, offeredTools, toolSet, mode,
      resultCapChars: limits.toolResultCap,
      inputBudgetChars: aiCfg.inputBudgetChars,
      pageId: session.page_id, pageText: sec.compare, updatedAt: sec.updatedAt || null,
      haystacks: new Map([[session.page_id, pageQuoteHaystack(sec.html)]]),
      ideeAnchors: dbIdeeAnchors(session.book_id), ideenAllowed,
      swiss: await swissSpellingForBook(session.book_id, userEmail),
      umfang: {
        gelesen: new Map(davor.map(d => [d.id, d.title])), bis: new Map(), suchen: 0,
        abschnitte: outline.filter(n => n.type === 'page' && n.id !== session.page_id).length,
      },
      befunde: [], befundKeys: new Map(), behoben: new Set(), vorschlaege: [], proposals: [],
    },
  };
}

const runPageLogikJob = makeAgenticChatJob({
  startLabel: 'Logik prüfen',
  errLabel: 'Logik-Prüfung',
  callProvider: undefined,
  resolveProvider: (userEmail) => resolveProvider({ userEmail }),
  jobType: 'chat',
  effortSettingKey: 'ai.claude.effort.pagechat',
  // Zweite Schicht hinter ./page-chat-mode.js#pageChatModeBlock («Erneut fragen» nach
  // einem Providerwechsel).
  validate: ({ userEmail }) => {
    if (!providerSupportsTools(resolveProvider({ userEmail }))) throw i18nError('error.PAGE_CHAT_MODE_UNAVAILABLE');
  },
  loadSession: (sessionId, userEmail) => getSessionWithBookName(parseInt(sessionId), userEmail, 'page'),
  prepare: _prepare,
  executeTool: async (name, input, ctx) => {
    if (name === WIDERSPRUCH_TOOL) return proposeWiderspruch(cleanProposalInput(input), ctx);
    const out = await executeTool(name, input, ctx);
    _recordUmfang(name, out, ctx);
    return out;
  },
  consumeFinalAnswer: ({ finalUse, toolLog, iterNum, logger }) => {
    const antwort = typeof finalUse.input?.antwort === 'string' ? finalUse.input.antwort : '';
    recordFinalAnswer(toolLog, logger, antwort, iterNum);
    return JSON.stringify({ antwort });
  },
  // Befunde ohne Schlusswort sind ein Ergebnis, kein Fehlschlag.
  parseFinal: (finalText, logger, ctx) => proposalsOnlyFallback(
    _parseChatResponse(finalText).antwort, ctx?.befunde?.length || 0, { onlyMarker: ONLY_FINDINGS_MARKER }),
  buildContextInfo: ({ toolLog, rounds, ctx, stopReason, costUsd }) => {
    const proposals = [...ctx.proposals, ...offeneBefundIdeen(ctx)];
    return {
      mode: 'agent',
      page_chat_mode: ctx.mode,
      tool_calls: toolLog,
      iterations: rounds,
      tool_set: ctx.toolSet,
      ...(stopReason ? { stop_reason: stopReason } : {}),
      ...(costUsd > 0 ? { cost_usd: Math.round(costUsd * 10000) / 10000 } : {}),
      logik_umfang: _umfangInfo(ctx.umfang),
      ...(ctx.befunde.length ? { logik_befunde: ctx.befunde } : {}),
      ...(proposals.length ? { proposals } : {}),
    };
  },
  // `updatedAt`: Stand des geprüften Textes, wie im klassischen Pfad.
  buildCompletePayload: ({ base, ctx }) => ({ ...base, updatedAt: ctx.updatedAt, proposals: ctx.vorschlaege.length + ctx.proposals.length }),
  buildSummary: ({ sessionId, toolLog, rounds, ctx }) =>
    `Logik-Prüfung (${ctx.mode}) session=${sessionId}, ${ctx.befunde.length} Widersprüche, ${ctx.vorschlaege.length} Ersetzungen, ${ctx.proposals.length} Ideen, ${toolLog.length} Tool-Calls, ${ctx.umfang.gelesen.size} von ${ctx.umfang.abschnitte} Abschnitten gelesen, ${ctx.umfang.suchen} Suchen, ${rounds} Runden`,
});

module.exports = { runPageLogikJob, WITHHELD_TOOLS };
