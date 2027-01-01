'use strict';
// Agentischer Recherche-Chat mit Web-Suche. Lebt als
// Panel in der Recherche-Karte. Rückwärtsgewandt: recherchiert + sammelt Material,
// schreibt NIE in den Buchtext. Vorschläge (propose_research_item) werden NICHT
// automatisch gespeichert — sie kommen in context_info.proposals zurück (jede URL
// mit `verified`: in diesem Lauf abgerufen ja/nein), der User bestätigt sie im
// Frontend (POST /research/chat-proposal, routes/research-chat-proposals.js).
// Dazu Ideen-Vorschläge (propose_idee; Suchweg SearXNG: final_answer.ideen) im Format von
// Abschnitts- und Buch-Chat (lib/chat-idee-proposals.js, PATCH /ideen/chat-proposal).
//
// Prompt-Cache: der System-Prompt (ein 1h-Block) ist über die Turns stabil. Was je Frage wechselt
// (Archiv-Stand, frühere Vorschläge, Schreibkontext), steht als `userPreamble` vor
// der Frage, und `cacheHistory` setzt den Breakpoint ans Ende des Verlaufs.
//
// Loop/Persistenz teilt sich diese Datei mit den anderen agentischen Chats über
// makeAgenticChatJob (routes/jobs/agentic-chat.js), Werkzeugsatz und Deckel über
// chat-tools/select.js und agentic-chat/limits.js; hier nur die Recherche-
// spezifischen Achsen (Web-Suche, Vorschläge, Quellen-Validierung).
//
// Suchweg (lib/websearch#webSearchMode): 'anthropic' = Claude mit Anthropics
// serverseitigem web_search; 'searxng' = jeder Provider mit Tool-Calling, Suche
// und Seitenlesen als Function-Tools (./research-web-tools.js).

const { getBookSettings } = require('../../db/schema');
const { countActiveResearchItems } = require('../../db/book-chat/research');
const { getPrompts, i18nError, bookResearchContext } = require('./shared');
const { researchChatGate } = require('../../lib/research-chat-gate');
const {
  toolsForRound, validateAnswerSources, sessionProposalMemory, sessionPriorSources, proposalsOnlyFallback,
  readMessageContext, loadResearchContext, markProposalUrls, researchIdeeProposals, mergeIdeenProposals,
} = require('./research-chat-helpers');
const { executeResearchTool } = require('./research-chat-tools');
const { entityList } = require('./chat-tools/tools-research');
const { mentionedEntities } = require('./research-chat-world');
const { routeResearchQuestion } = require('./research-chat-triage');
const { prepareChatTools } = require('./chat-tools/select');
const { maxToolIterFor, agentLimits } = require('./agentic-chat/limits');
const { makeAgenticChatJob, recordFinalAnswer, finalAnswerText } = require('./agentic-chat');
const appSettings = require('../../lib/app-settings');
const { getSessionWithBookName } = require('../../db/chat-sessions');
const { resolveProvider } = require('../../lib/ai');
const { webSearchMode } = require('../../lib/websearch');
const { extractUrls, MAX_PAGE_READS, PAGE_TEXT_MAX, PAGE_OVERHEAD } = require('./research-web-tools');

const WEB_TOOLS = ['web_search', 'read_web_page'];

function _maxWebSearches() {
  return parseInt(appSettings.get('jobs.research_chat.max_web_searches'), 10) || 10;
}
// Eigener Deckel für read_web_page: der allgemeine rechnet, als könne jeder Aufruf
// jeder Runde voll ausfallen, und schnitt Seiten bei ~4K ab — eine Tabellenzeile
// weiter unten erreichte das Modell nie. Seitenaufrufe zählt der Handler selbst
// (MAX_PAGE_READS); alle zusammen bekommen höchstens 40 % des Input-Budgets, der
// Rest bleibt System-Prompt, Verlauf und Suchtreffern. Nie unter dem allgemeinen
// Deckel, nie über PAGE_TEXT_MAX samt Hülle.
function _pageResultCapChars(generalCap, aiCfg) {
  const share = Math.floor((aiCfg.inputBudgetChars * 0.4) / MAX_PAGE_READS);
  return Math.max(generalCap, Math.min(PAGE_TEXT_MAX + PAGE_OVERHEAD, share));
}

// Alle Vorschläge einer Antwort: neue Fundstücke, Änderungen, Ideen, Einreichungen.
const _allProposals = (ctx) => [ctx?.proposals, ctx?.changeProposals, ctx?.ideenProposals, ctx?.submissionProposals].flatMap(l => l || []);
const _proposalCount = (ctx) => _allProposals(ctx).length;

function _collectFinalIdeen(finalUse, ctx) {
  if (ctx) ctx.ideenProposals = mergeIdeenProposals(ctx.ideenProposals, researchIdeeProposals(finalUse.input?.ideen, ctx.researchContext, ctx.bookId));
}

const runResearchChatJob = makeAgenticChatJob({
  startLabel: 'Recherche-Chat',
  errLabel: 'Recherche-Chat',
  // Effektiver Provider des Users (KI-Profil > global). Ob er suchen kann, prüft
  // das Gate (validate); das Frontend blendet das Panel nach demselben Gate aus.
  callProvider: undefined,
  resolveProvider: (userEmail) => resolveProvider({ userEmail }),
  jobType: 'research-chat',
  effortSettingKey: 'ai.claude.effort.researchchat',
  // Dieselbe Prüfung blockt schon POST /jobs/research-chat (vor dem Speichern der
  // Frage); hier nochmals, weil Setting/Provider zwischen POST und Queue-Start
  // wechseln können.
  validate: ({ userEmail }) => {
    const block = researchChatGate(userEmail);
    if (block) throw i18nError(block.i18nKey);
  },

  loadSession: (sessionId, userEmail) => getSessionWithBookName(parseInt(sessionId), userEmail, 'research'),

  // Kleine Sachfrage → günstigere Stufe und wenige Suchen (./research-chat-triage.js).
  route: routeResearchQuestion,

  async prepare({ route, session, userEmail, provider, aiCfg, logger, jobSignal, userMsgId, message }) {
    const prompts = await getPrompts(userEmail);
    const {
      buildResearchChatAgentSystemPrompt, buildResearchChatTools, buildResearchProposalMemoryBlock,
      RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION, RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION_SEARXNG, buildResearchWritingContextBlock,
      researchSearchStatusNote, buildMentionedEntitiesBlock, EXPOSE_HIDDEN_BUCHTYPEN,
    } = prompts;
    const itemCount = countActiveResearchItems(session.book_id);
    const maxToolIter = maxToolIterFor('jobs.research_chat.max_tool_iter', 6, provider, userEmail);
    const limits = agentLimits(maxToolIter, aiCfg);
    const maxWebSearches = Math.min(_maxWebSearches(), route?.maxWebSearches ?? Infinity);
    const mode = webSearchMode(userEmail);
    const searxng = mode === 'searxng';
    // Figuren + Schauplätze: im System-Prompt die Namen, die Beschreibung der in der
    // Frage genannten vor der Frage — der Welt-Kontext reicht so in die erste Web-Suche,
    // ohne dass jede kleine Sachfrage die ganze Liste bezahlt. Gleiche Quelle wie das
    // Werkzeug list_book_entities → kein Drift.
    const entityCtx = { bookId: session.book_id, userEmail };
    const figures = entityList('figur', entityCtx, { withNames: true });
    const locations = entityList('ort', entityCtx);
    // Recherche-Profil des Buchs (Freitext + Domain-Eingrenzung). Geht doppelt in
    // den Call: als Klartext in den System-Prompt UND als `allowed_domains` ans
    // serverseitige web_search — nur das Werkzeug grenzt wirklich ein, nur der
    // Prompt sagt dem Modell, DASS es eingegrenzt ist.
    const bookSettings = getBookSettings(session.book_id, userEmail);
    const researchProfile = {
      text: bookSettings.research_profile || '',
      domains: bookSettings.research_domains || [],
    };
    // Buch-Kontext: NUR Sprachnorm + Buchtyp/Autoren-Angaben/Hauptland — nicht der
    // ganze Buch-Chat-Prompt. Dessen Persona („kritischer Lektor, Feedback zu Stil")
    // überstimmte sonst das Verbot von Stil-Vorschlägen weiter oben.
    const bookContext = bookResearchContext(prompts, bookSettings);
    // Werkzeugsatz wie in allen agentischen Chats (chat-tools/select.js): Lese-Werkzeuge
    // der Spalte `research`, ohne Daten/Endpunkt (leeres Archiv, keine Embeddings)
    // weggelassen, plus Web- und Ausgabe-Werkzeuge des Suchwegs. Anthropic:
    // max_uses = Web-Such-Deckel (research-chat-helpers.js#toolsForRound). SearXNG: den Deckel hält der Handler. Die
    // Liste bleibt danach für den ganzen Lauf gleich (Prompt-Cache).
    // Verlagsrecherche nur, wo das Buch eingereicht werden kann (Buchtypen mit Exposé).
    const submissions = !EXPOSE_HIDDEN_BUCHTYPEN.includes(bookSettings.buchtyp);
    const outputTools = buildResearchChatTools({ allowedDomains: researchProfile.domains, webSearchMode: mode, submissions });
    const { tools, toolNames, offeredTools, unavailable } = prepareChatTools({
      chat: 'research', prompts, provider, userEmail,
      ctx: { bookId: session.book_id, sessionId: session.id, userEmail, logger },
      outputTools: searxng ? outputTools : toolsForRound(outputTools, 0, maxWebSearches),
      // Manuskripttext nur, wo kein Seitenlesen angeboten ist — dieselbe Regel wie
      // der Textauszug im Schreibkontext (buildResearchWritingContextBlock): wer
      // fremde Seiten liest, kann angestiftet werden, Buchtext in eine URL zu
      // packen. Auf dem Suchweg SearXNG gibt es darum kein «eingearbeitet».
      withhold: searxng ? ['search_passages', 'get_pages'] : [],
    });
    // Archiv-Stand + frühere Vorschläge dieser Session (gespeichert ja/nein) —
    // Folge-Turns sollen sie kennen, ohne dass sie in der Gesprächshistorie stehen.
    const proposalMemory = buildResearchProposalMemoryBlock(sessionProposalMemory(session.id, 30, session.book_id), { toolNames, itemCount });
    // Schreibkontext DIESER Frage (Kontext-Chip): an der User-Nachricht abgelegt
    // (_handleChatPost → context_info.research_context). Ein Lesefehler kostet
    // nur den Block, nicht die Antwort.
    let writingContext = '';
    const researchContext = readMessageContext(userMsgId);
    try {
      const wc = await loadResearchContext(researchContext, session.book_id);
      writingContext = buildResearchWritingContextBlock(wc, { toolNames });
    } catch (e) {
      logger.warn(`Schreibkontext nicht geladen: ${e.message}`);
    }
    // System-Prompt ohne Volatiles (itemCount null → Zahl steht im Archiv-Stand).
    // Ein Block mit 1h-TTL wie in Buch-, Plot- und Ideen-Chat: zwischen zwei Fragen
    // liegen meist mehr als fünf Minuten, mit der 5-min-Voreinstellung schrieb jede
    // Folgefrage Werkzeuge + System neu.
    const systemPrompt = [{
      text: buildResearchChatAgentSystemPrompt(
        session.book_name || '', null, maxToolIter, figures, locations, researchProfile,
        { maxWebSearches, bookContext, webSearchMode: mode, toolNames },
      ),
      ttl: '1h',
    }];
    // Pro Frage wechselnder Kontext vor die Frage, wie im Buch-Chat.
    const mentioned = buildMentionedEntitiesBlock(mentionedEntities(message, figures, locations));
    const turnBlocks = [proposalMemory, mentioned, writingContext].map(b => String(b || '').trim()).filter(Boolean);
    const userPreamble = turnBlocks.length ? `${turnBlocks.join('\n\n')}\n\n=== FRAGE ===` : null;

    // Deckel wie in allen agentischen Chats; gelesene Webseiten (SearXNG) bekommen
    // ihren eigenen, grösseren Deckel — die API wertet Seiten beim Suchweg
    // Anthropic selbst aus.
    const toolResultCap = limits.toolResultCap;
    const pageResultCap = searxng ? _pageResultCapChars(toolResultCap, aiCfg) : null;
    logger.info(`Recherche-Chat: Suchweg=${mode}, ${tools.length} Werkzeuge${unavailable.length ? ` (ohne Daten/Endpunkt: ${unavailable.join(', ')})` : ''}, Ergebnis-Deckel ${toolResultCap} Zeichen${pageResultCap ? ` (Seiten ${pageResultCap})` : ''}.`);

    return {
      systemPrompt,
      tools,
      ...(userPreamble ? { userPreamble } : {}),
      cacheHistory: true,
      // Web-Such-Gesamtdeckel über alle Runden (nur Suchweg Anthropic): erreicht →
      // keine weitere Runde, Synthese aus den Treffern — die API sucht sonst im
      // nächsten Turn weiter. Auf SearXNG hält der Handler den Deckel selbst
      // (research-web-tools.js); weitere Runden lesen dort die gefundenen Seiten,
      // statt mit den blossen Snippets zu antworten.
      ...(searxng ? {} : { stopBeforeRound: ({ webSearches }) => (webSearches >= maxWebSearches ? 'web_cap' : null) }),
      // Stand der Web-Suchen nach jeder Runde (beide Suchwege): das Modell sieht, dass
      // noch Suchen übrig sind, statt eine abgelehnte Suche als Ende zu lesen.
      ...(offeredTools.has('web_search')
        ? { roundStatus: ({ webSearches, unrunSearches }) => researchSearchStatusNote(webSearches, maxWebSearches, unrunSearches) } : {}),
      // Suchen des SearXNG-Handlers (ctx.web) für Deckel, context_info, Zusammenfassung.
      webStats: (ctx) => (ctx.web ? { searches: ctx.web.searches, queries: ctx.web.queries, results: ctx.web.results } : null),
      maxToolIter,
      tokenBudget: aiCfg.inputBudgetTokens,
      ...limits, // toolResultCap, maxToolsPerRound, roundResultCapChars, inputTokenCap
      ...(searxng ? { toolResultCaps: { read_web_page: pageResultCap } } : {}),
      // Vorschläge sammeln nur (kein Runden-Deckel, auch in der Synthese erlaubt);
      // Suchen und Seitenabrufe einer Runde laufen gleichzeitig und sind reine Lese-
      // Werkzeuge (in der final_answer-Runde nicht mehr ausgeführt).
      collectTools: ['propose_research_item', 'propose_idee', 'propose_submission'],
      // Steht die Antwort schon als Text neben dem Vorschlag, schriebe die nächste Runde
      // sie nochmals, ohne die Belege der API. Nicht auf SearXNG: dort belegt nur
      // `final_answer.quellen` gelesene Seiten.
      answerBesideCollect: !searxng,
      ...(searxng ? { parallelTools: WEB_TOOLS, readOnlyTools: new Set(WEB_TOOLS) } : {}),
      forceFinalInstruction: searxng ? RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION_SEARXNG : RESEARCH_CHAT_FORCE_FINAL_INSTRUCTION,
      ctx: {
        bookId: session.book_id, sessionId: session.id, userEmail,
        jobSignal, logger, offeredTools,
        // Suchweg SearXNG: kein Manuskripttext im Lauf (withhold oben) — wirkt in
        // research-chat-tools.js (Verlaufssuche) und research-chat-change.js (Status).
        manuscriptWithheld: searxng,
        proposals: [], // propose_research_item sammelt hier; nach dem Loop in context_info
        changeProposals: [], // propose_research_item mit item_id (research-chat-change.js)
        // propose_idee (Suchweg Anthropic) und final_answer.ideen (SearXNG) am Schreibkontext
        // (researchIdeeProposals), zusammengeführt in consumeFinalAnswer.
        researchContext,
        ideenProposals: [],
        submissionProposals: [], // propose_submission (research-chat-submission.js)
        answerSourcesRaw: null, // final_answer.quellen (ungeprüft) → buildContextInfo validiert
        literatureHits: [],     // lookup_literature-Treffer (url/title) — zulässige Belege neben den Web-Treffern
        maxWebSearches,
        lookup: !!route?.lookup,
        // Links der User-Nachricht: lesbare URLs (SearXNG) und belegte
        // Vorschlags-URLs (markProposalUrls, beide Suchwege).
        userMessageUrls: extractUrls(message),
        // Geprüfte Quellen der jüngsten Antworten: lesbar und belegbar wie Treffer
        // dieses Laufs (Folgefrage «lies die zweite Quelle genauer»).
        priorSources: sessionPriorSources(session.id),
        // Nur vom SearXNG-Handler gelesen (research-web-tools.js):
        allowedDomains: researchProfile.domains,
        searchLanguage: bookSettings.language || '',
        resultCapChars: toolResultCap,
        ...(pageResultCap ? { pageResultCapChars: pageResultCap } : {}),
      },
    };
  },

  executeTool: (name, input, ctx) => executeResearchTool(name, input, ctx),

  // Nachfrage bei angekündigtem, nie abgegebenem Vorschlag (agentic-chat/proposal-followup.js).
  collectedProposals: _allProposals,
  collectFromFinal: ({ finalUse, ctx }) => _collectFinalIdeen(finalUse, ctx),

  // Recherche kennt keine Zitat-Validierung — antwort schlicht extrahieren.
  consumeFinalAnswer: ({ finalUse, ctx, toolLog, iterNum, logger }) => {
    const raw = typeof finalUse.input?.antwort === 'string' ? finalUse.input.antwort : '';
    _collectFinalIdeen(finalUse, ctx);
    // Leere Antwort trotz Vorschlägen ist kein Abbruch: eigener Hinweis statt
    // „Iterationen erschöpft".
    const antwort = proposalsOnlyFallback(raw, _proposalCount(ctx));
    if (ctx && Array.isArray(finalUse.input?.quellen)) ctx.answerSourcesRaw = finalUse.input.quellen;
    recordFinalAnswer(toolLog, logger, antwort, iterNum);
    return JSON.stringify({ antwort });
  },

  // Auch ohne final_answer (Loop-Platzhalter): gesammelte Vorschläge stehen mit
  // Hinweis da statt hinter «Iterationen erschöpft».
  parseFinal: (finalText, logger, ctx) => {
    const antwort = finalAnswerText(finalText, logger, 'Recherche-Chat');
    return proposalsOnlyFallback(antwort || '__i18n:chat.errors.maxIterReached__', _proposalCount(ctx));
  },

  buildContextInfo: ({ toolLog, rounds, webSearches, webResults, webQueries, citedUrls = [], ctx, stopReason, costUsd }) => ({
    mode: 'research',
    // Stelle, für die DIESE Frage gestellt wurde (Kontext-Chip beim Senden) — damit
    // verknüpft das Speichern eines Vorschlags, nicht mit dem Chip von jetzt.
    // null = ohne Stelle gefragt.
    research_context: ctx.researchContext || null,
    tool_calls: toolLog,
    iterations: rounds,
    web_searches: webSearches,
    web_search_cap: ctx.maxWebSearches,
    ...(ctx.lookup ? { lookup: true } : {}), // als kleine Sachfrage eingestuft
    ...(stopReason ? { stop_reason: stopReason } : {}),
    // Kosten dieser Antwort (Tokens + Web-Suchen, lib/pricing) — UI zeigt sie am Fuss.
    ...(Number.isFinite(costUsd) ? { cost_usd: Math.round(costUsd * 10000) / 10000 } : {}),
    // Gelaufene Suchbegriffe (server_tool_use.input.query), falls der Loop sie liefert.
    ...(Array.isArray(webQueries) && webQueries.length ? { web_queries: webQueries.slice(0, 50) } : {}),
    // Web-Such-Trefferdokumente in Auftrittsreihenfolge (1-basiert). Das Frontend
    // löst die `<cite index="N-…">`-Marker des Modells über die Position N auf und
    // rendert klickbare Quell-Links + eine Quellenliste.
    ...(webResults.length ? { sources: webResults } : {}),
    // Vom Modell benannte Belege (final_answer.quellen), gegen webResults geprüft.
    // Das Frontend bevorzugt sie vor den cite-Markern (robuster als Index-Zuordnung).
    ...(() => {
      // Zulässige Belege neben den Treffern: Literatur-Register und gelesene Seiten
      // (read_web_page, inkl. Redirect-Ziel).
      // Prosa-Abschluss ohne final_answer: die Belege, die die API am Text mitliefert.
      const answerSources = validateAnswerSources(ctx.answerSourcesRaw?.length ? ctx.answerSourcesRaw : citedUrls, webResults, {
        extra: [...ctx.literatureHits, ...(ctx.web?.pages || []), ...(ctx.priorSources || [])],
      });
      return answerSources.length ? { answer_sources: answerSources } : {};
    })(),
    // Speicher-Vorschläge — Frontend rendert sie als „Als … speichern"-Buttons.
    // Jede URL trägt `verified`: in diesem Lauf abgerufen/geliefert ja/nein.
    // Reihenfolge: neue Fundstücke, dann Änderungen an bestehenden Einträgen
    // (`type: 'research_update'|'research_archive'|'research_merge'`, POST
    // /research/chat-proposal/apply), dann Ideen (`type: 'idee_create'`, PATCH
    // /ideen/chat-proposal), dann Einreichungs-Vorschläge (`type: 'submission_create'|
    // 'vergleichstitel_add'`, POST /submissions/chat-proposal/apply). Die neuen Fundstücke behalten so ihren Index
    // (POST /research/chat-proposal, research-chat-proposals.js).
    ...(_proposalCount(ctx) ? {
      proposals: [
        ...markProposalUrls(ctx.proposals, { ctx, webResults }),
        ...markProposalUrls(ctx.changeProposals, { ctx, webResults }),
        ...ctx.ideenProposals,
        ...markProposalUrls(ctx.submissionProposals, { ctx, webResults }),
      ],
    } : {}),
  }),

  buildCompletePayload: ({ base, ctx }) => ({ ...base, proposals: _proposalCount(ctx) }),

  buildSummary: ({ sessionId, toolLog, webSearches, ctx }) =>
    `Recherche-Chat session=${sessionId}, ${toolLog.length} Tool-Calls, ${webSearches} Web-Suchen, ${ctx.proposals.length} Vorschläge, ${ctx.changeProposals.length} Änderungen, ${ctx.ideenProposals.length} Ideen, ${ctx.submissionProposals.length} Einreichungs-Vorschläge`,
});

module.exports = { runResearchChatJob };
