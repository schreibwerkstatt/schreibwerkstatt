'use strict';
// Agentischer Buch-Chat (Tool-Use). Loop/Persistenz kommen aus makeAgenticChatJob
// (../agentic-chat.js); hier nur die Buch-Chat-spezifischen Achsen: Provider-
// Override, Werkzeugsatz inkl. generate_image, Erst-Kontext, Kosten-Deckel pro
// Antwort, final_answer-Zitat-Validierung (persistiert als Fussnoten), Recherche-
// Hinweis für Fragen zur Aussenwelt, context_info. Klassischer Pfad + Dispatcher:
// ./book-chat.js.

const { listWorldFacts, worldFactsScanState } = require('../../../db/schema');
const { resolveProvider, providerClass } = require('../../../lib/ai');
const { isTagebuchBook } = require('../../../lib/buchtyp');
const { getPrompts, getBookPrompts, getFiguren, getLatestReview } = require('../shared');
const { executeTool, validateFinalAnswerCitations } = require('../chat-tools');
const { MAX_FINAL_CITATIONS } = require('../chat-tools/citations');
const { citationsFromAnswer } = require('../chat-tools/answer-citations');
const { makeAgenticChatJob, recordFinalAnswer } = require('../agentic-chat');
const { prepareChatTools } = require('../chat-tools/select');
const { maxToolIterFor, agentLimits } = require('../agentic-chat/limits');
const embed = require('../../../lib/embed');
const { agentPreContext, preContextStatus, retrievalQuery } = require('./book-chat-retrieval');
const appSettings = require('../../../lib/app-settings');
const { getSessionWithBookName } = require('../../../db/chat-sessions');
const { getPageWithChapter } = require('../../../db/book-chat/text');
const { resolvePageBookId } = require('../../../lib/content-ownership');
const { figurenBlockChars, weltfaktenBlockChars, _parseChatResponse } = require('./shared');
const { runBookChatJob, _applyBookChatAiOverrides, fullBookPossible } = require('./book-chat');
const { MAX_CHAT_IDEE_PROPOSALS } = require('../../../lib/chat-idee-proposals');
const { proposeIdeeCreate, dbIdeeAnchors } = require('../idee-create-proposal');
const { err: proposalErr } = require('../proposal-chat-shared');
const { getBookRole, hasMinRole } = require('../../../db/book-access');

// ── Agentic Buch-Chat (Tool-Use) ───────────────────────────────────────────────
// Ersetzt runBookChatJob, wenn der effektive Provider Werkzeuge kann (und
// jobs.book_chat.mode != 'classic'). Der Agent ruft Werkzeuge des gemeinsamen
// Katalogs (../chat-tools/) auf, statt alle Seiten vorab zu laden. Werkzeugsatz und
// Deckel kommen aus den gemeinsamen Modulen aller agentischen Chats
// (../chat-tools/select.js, ../agentic-chat/limits.js).

// Per-Iteration-Limit für Input-Tokens (Context-Window-Schutz, nicht kumulativ).
// Default = `ai.<provider>.context_window` − `ai.<provider>.max_tokens_out` − Puffer.
// Prompt-Caching macht wiederholte Tokens ohnehin billig, deshalb kein Summen-Budget.
// Das Setting darf das Budget nur senken: über dem Fenster griffe der Kontext-Schutz
// im Loop nie, und der Call scheiterte erst beim Provider.
function _bookChatTokenBudget(aiCfg) {
  const set = parseInt(appSettings.get('jobs.book_chat.token_budget'), 10);
  return set > 0 ? Math.min(set, aiCfg.inputBudgetTokens) : aiCfg.inputBudgetTokens;
}

// final_answer-Tool-Use auswerten: Zitate validieren (Beweisspur, nicht blockierend),
// toolLog-Eintrag schreiben und den antwort-Envelope zurückgeben. Geteilt zwischen
// der regulären Loop-Terminierung und dem erzwungenen Synthese-Turn.
async function _consumeFinalAnswer(finalUse, ctx, toolLog, iterNum, logger) {
  const antwort = typeof finalUse.input?.antwort === 'string' ? finalUse.input.antwort : '';
  // Validiert (und als Fussnote gezeigt) werden höchstens MAX_FINAL_CITATIONS —
  // dieselbe Liste geht in Validator, toolLog-Zähler und Fussnoten.
  const zitate  = Array.isArray(finalUse.input?.zitate) ? finalUse.input.zitate.slice(0, MAX_FINAL_CITATIONS) : null;
  let citationValidation = null;
  let invalidCount = 0;
  if (zitate && zitate.length) {
    try {
      citationValidation = await validateFinalAnswerCitations(zitate, ctx);
      invalidCount = citationValidation.filter(v => !v.valid).length;
      if (invalidCount > 0) {
        logger.warn(`final_answer: ${invalidCount}/${citationValidation.length} Zitate ungültig (siehe context_info).`);
      }
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      logger.warn(`final_answer-Zitat-Validierung fehlgeschlagen: ${e.message}`);
      citationValidation = [{ valid: false, reason: `validator_error: ${e.message}` }];
      invalidCount = 1;
    }
  }
  recordFinalAnswer(toolLog, logger, antwort, iterNum, {
    input: zitate ? { zitate_count: zitate.length } : {},
    entry: citationValidation ? { citation_validation: citationValidation, citations_invalid: invalidCount } : {},
    logNote: ` zitate=${zitate?.length || 0} invalid=${invalidCount}`,
  });
  if (zitate && zitate.length) ctx.citations = _buildCitations(zitate, citationValidation, ctx.bookId);
  return JSON.stringify({ antwort });
}

// Zitate einer Antwort als Fussnoten-Datensatz für context_info.citations. Nur Daten
// aus dem eigenen Buch bekommen einen Seitennamen (= Sprungziel); eine fremde oder
// unbekannte Seite bleibt ohne Link. Text gedeckelt — die Fussnote ist ein Beleg,
// keine Kopie der Seite.
// Die Buchzugehörigkeit wird hier selbst geprüft und NICHT aus dem Validator-Ergebnis
// abgeleitet: der meldet `bad_shape` (oder bei eigenem Fehler `validator_error`), bevor
// er das Buch prüft — ein fehlendes `page_not_in_book` heisst darum nicht «eigenes Buch».
const CITATION_QUOTE_MAX = 400;
function _buildCitations(zitate, validation, bookId) {
  return zitate.slice(0, MAX_FINAL_CITATIONS).map((z, i) => {
    const v = Array.isArray(validation) ? validation[i] : null;
    const pageId = Number.isInteger(z?.page_id) ? z.page_id : null;
    const inBook = pageId != null && bookId != null && resolvePageBookId(pageId) === bookId;
    const row = inBook ? getPageWithChapter(pageId) : null;
    const quote = String(z?.quote ?? v?.actual ?? '').slice(0, CITATION_QUOTE_MAX);
    return {
      n: i + 1,
      page_id: row ? pageId : null,
      page_name: row?.page_name || null,
      quote,
      valid: !!v?.valid,
      ...(v && !v.valid && v.reason ? { reason: String(v.reason).split(':')[0] } : {}),
    };
  });
}

// Ideen-Vorschläge (Werkzeug propose_idee): sammeln in ctx.proposals, sobald das
// Modell sie macht — sie überstehen so auch einen Prosa-Abschluss ohne final_answer.
// Anker nur im eigenen Buch (dbIdeeAnchors), nichts wird angelegt; der User erfasst
// jeden einzeln (POST /ideen). Ohne Schreibrecht bietet der Lauf das Werkzeug gar
// nicht an; ein trotzdem geschickter Aufruf wird abgelehnt.
function _proposeIdee(input, ctx) {
  if (ctx.ideenAllowed === false) return proposalErr('Ideen-Vorschläge sind für diese Rolle nicht freigegeben.', 'notAllowed');
  if (!ctx.ideeAnchors) ctx.ideeAnchors = dbIdeeAnchors(ctx.bookId);
  return proposeIdeeCreate(input || {}, ctx, ctx.ideeAnchors, { maxPerAnswer: MAX_CHAT_IDEE_PROPOSALS });
}

// Recherche-Hinweis (Werkzeug propose_recherche, Fragen zur Aussenwelt, siehe
// buildBookChatOutsideWorldRule): sammelt in ctx.recherche, sobald das Modell ihn
// gibt — wie propose_idee übersteht er so einen Prosa-Abschluss ohne final_answer.
// Die Frage geht unverändert als Text an den Recherche-Chat — gedeckelt, nicht
// umformuliert. Ein zweiter Aufruf ersetzt den ersten (eine Übergabe je Antwort).
const RECHERCHE_FRAGE_MAX = 1000;
function _proposeRecherche(input, ctx) {
  const frage = typeof input?.frage === 'string' ? input.frage.trim().slice(0, RECHERCHE_FRAGE_MAX) : '';
  if (!frage) return proposalErr('`frage` fehlt.', 'missing');
  ctx.recherche = { frage };
  return { ok: true };
}

function _executeBookChatTool(name, input, ctx) {
  if (name === 'propose_idee') return _proposeIdee(input, ctx);
  if (name === 'propose_recherche') return _proposeRecherche(input, ctx);
  return executeTool(name, input, ctx);
}

// Welt-Fakten fuer den stabilen (gecachten) Prompt-Block. `scanned` reist mit, damit
// buildWeltfaktenBlock einen NICHT erhobenen Index von einem leeren unterscheiden kann
// — ein leerer Block wuerde als «diese Welt hat keine Regeln» gelesen. Nicht-fatal:
// ein DB-Fehler kostet den Block, nicht den Chat.
function _agentWeltContext(bookId, userEmail, logger) {
  try {
    const fakten = listWorldFacts(bookId, userEmail, { withRefuted: true });
    const { scanned } = worldFactsScanState(bookId, userEmail);
    return { scanned, fakten };
  } catch (e) {
    logger.warn(`Welt-Fakten-Block uebersprungen (${e.message}).`);
    return null;
  }
}

// Absolute Deckel der zwei buch-stabilen Prompt-Blöcke im agentischen Pfad
// (~12k bzw. ~6k Tokens). Was darüber hinausgeht, weist der jeweilige Block als
// gekappt aus und verweist aufs Detail-Werkzeug.
const AGENT_FIGUREN_MAX_CHARS    = 48000;
// Deckel-Abbrüche, nach denen die Karte «Nochmals mit ganzem Buch» anbietet
// (public/js/chat/book-chat.js#_bookChatCanRetry).
const FULL_RETRY_STOPS = new Set(['input_cap', 'max_iter']);
const AGENT_WELTFAKTEN_MAX_CHARS = 24000;

// Antwort ohne `zitate` (v.a. Prosa-Abschluss ohne final_answer): Belege aus den
// Zitaten im Text. Nicht-fatal — die fertige Antwort geht vor.
async function _answerCitations(antwort, toolLog, ctx, logger) {
  if (ctx.citations?.length || !antwort) return ctx.citations;
  try {
    const found = await citationsFromAnswer(antwort, {
      bookId: ctx.bookId, toolLog, preContextPageIds: ctx.preContextPageIds, jobSignal: ctx.jobSignal,
    });
    if (found.length) logger?.info?.(`Antwort ohne zitate: ${found.length} Beleg(e) aus dem Text ergänzt.`);
    return _buildCitations(found, found.map(() => ({ valid: true })), ctx.bookId);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    logger?.warn?.(`Belege aus dem Antworttext fehlgeschlagen: ${e.message}`);
    return null;
  }
}

// context_info einer agentischen Antwort. Async: «Nochmals mit ganzem Buch» misst den
// Buchumfang nur nach einem Deckel-Abbruch (FULL_RETRY_STOPS) — nur dort zeigt die
// Karte den Knopf, jede andere Antwort spart sich die Messung.
async function _bookChatContextInfo({ toolLog, rounds, ctx, stopReason, costUsd, antwort, logger }) {
  const citations = await _answerCitations(antwort, toolLog, ctx, logger);
  return {
    mode: 'agent',
    tool_calls: toolLog,
    iterations: rounds,
    ...(stopReason ? { stop_reason: stopReason } : {}),
    ...(costUsd > 0 ? { cost_usd: Math.round(costUsd * 10000) / 10000 } : {}),
    ...(citations?.length ? { citations } : {}),
    ...(ctx.recherche ? { recherche_hinweis: true, recherche_frage: ctx.recherche.frage } : {}),
    ...(ctx.proposals?.length ? { proposals: ctx.proposals } : {}),
    ...(ctx.toolSet ? { tool_set: ctx.toolSet, tools_offered: ctx.toolsOffered } : {}),
    ...(ctx.komplettMissing ? { komplett_missing: true } : {}),
    ...(ctx.preContext ? { pre_context: ctx.preContext } : {}),
    fullPossible: FULL_RETRY_STOPS.has(stopReason) && ctx.fullCheck
      ? await fullBookPossible(ctx.fullCheck) : false,
    // Im Chat generierte Bilder — Frontend rendert sie unter der Antwort.
    ...(ctx.images.length ? { images: ctx.images } : {}),
  };
}

// Agentischer Buch-Chat: ruft Tools aus dem gemeinsamen Katalog (../chat-tools/) auf, um
// Fragen über den gesamten Buchindex zu beantworten, statt alle Seiten vorab zu
// laden. Loop/Persistenz kommen aus makeAgenticChatJob (siehe agentic-chat.js);
// hier nur die Buch-Chat-spezifischen Achsen (Provider-Override, Tool-Set inkl.
// generate_image, final_answer-Zitat-Validierung, context_info mit Bildern).
const runBookChatJobAgent = makeAgenticChatJob({
  startLabel: 'Agent',
  errLabel: 'Agent',
  callProvider: undefined,   // lässt lib/ai den (ggf. via setContext überschriebenen) Provider auflösen
  resolveProvider: (userEmail, logger) => {
    const effectiveProvider = resolveProvider({ userEmail });
    _applyBookChatAiOverrides(effectiveProvider, logger);
    return effectiveProvider;
  },
  jobType: 'book-chat',

  // kind 'book': zweite Schicht hinter dem POST-Handler — eine Session anderer Art
  // läuft hier nie, auch nicht über einen direkten Job-Aufruf.
  loadSession: (sessionId, userEmail) => getSessionWithBookName(parseInt(sessionId), userEmail, 'book'),

  async prepare({ session, userEmail, provider, aiCfg, logger, jobSignal, message, history }) {
    const prompts = await getPrompts(userEmail);
    const {
      buildBookChatAgentSystemPrompt, buildBookChatPreContext, bookChatOutputTools,
      BOOK_CHAT_FORCE_FINAL_INSTRUCTION, buildBookChatOutsideWorldRule, BOOK_CHAT_IDEEN_CHAT_RULE, BOOK_CHAT_BUDGET_FINAL_INSTRUCTION,
    } = prompts;
    const figuren = getFiguren(session.book_id, userEmail);
    const review  = getLatestReview(session.book_id, userEmail);
    const { SYSTEM_BOOK_CHAT: bookChatSys } = await getBookPrompts(session.book_id, userEmail);
    const maxToolIter = maxToolIterFor('jobs.book_chat.max_tool_iter', 6, provider, userEmail);
    const limits = agentLimits(maxToolIter, aiCfg);
    // Erst-Kontext: die semantisch nächsten Passagen zur Frage, bevor der Loop startet.
    // Die häufigste Frageform ist eine schmale Faktenfrage; ohne diesen Block beginnt der
    // Agent bei null und lädt im Zweifel ganze Kapitel — der Block kostet ein paar Tausend
    // Tokens, eine Volltext-Runde ein Vielfaches. Nicht-fatal: fällt der Embedding-
    // Endpunkt aus, läuft der Agent wie vorher rein über seine Werkzeuge.
    const preContext = await agentPreContext(session.book_id, retrievalQuery(message, history), { signal: jobSignal, logger, userEmail });
    const embOn = embed.isEnabled();
    // Werkzeugsatz: Slim/voll nach Provider-Klasse, ohne Werkzeuge ohne Endpunkt oder
    // ohne Daten im Buch; Prompt, Beschreibungen und Handler-Hinweise nennen nur, was
    // angeboten wird (ctx.offeredTools).
    const toolCtx = { bookId: session.book_id, sessionId: session.id, userEmail, logger };
    // Ideen übernehmen darf nur, wer schreiben darf (POST /ideen: editor). Ein Lektor,
    // dem das Buch den Buch-Chat freigibt, bekommt propose_idee gar nicht angeboten.
    // Ohne book_access-Zeile (Admin) bleibt es beim Standard.
    const role = getBookRole(session.book_id, userEmail);
    const ideenAllowed = !role || hasMinRole(role, 'editor');
    const { tools, toolNames, toolSet, offeredTools, unavailable } = prepareChatTools({
      chat: 'book', prompts, provider, userEmail, ctx: toolCtx, outputTools: bookChatOutputTools({ ideen: ideenAllowed }),
    });
    // Figuren- und Welt-Fakten-Block: absolut gedeckelt, nicht nur relativ zum
    // Kontextfenster. Auf einem 1M-Fenster griffen die relativen Deckel nie, und
    // ein ausanalysiertes Buch trug so über 200k Zeichen Dossier in JEDE Iteration.
    // Der Agent hat für beides Detail-Werkzeuge (Figurenprofil, Welt-Fakten).
    const figurenMaxChars = Math.min(figurenBlockChars(aiCfg), AGENT_FIGUREN_MAX_CHARS);
    // Welt-Fakten: kurze, schon verdichtete Buchaussagen — Stufe 1 der Kosten-Leiter.
    // Buch-stabil, darum im gecachten Block 1 und nicht im Erst-Kontext.
    const welt = _agentWeltContext(session.book_id, userEmail, logger);
    const weltfaktenMaxChars = Math.min(weltfaktenBlockChars(aiCfg), AGENT_WELTFAKTEN_MAX_CHARS);
    const systemPrompt = buildBookChatAgentSystemPrompt(
      session.book_name || '', figuren, review, bookChatSys, maxToolIter,
      {
        semantic: embOn, toolNames,
        figurenMaxChars, welt, weltfaktenMaxChars,
        tagebuch: isTagebuchBook(session.book_id, userEmail),
      },
    );
    // Erst-Kontext: pro Frage andere Bytes — darum NICHT im System-Prompt, sondern als
    // Textblock vor der Frage in deren User-Nachricht (userPreamble). So bleiben
    // Werkzeuge + System + Historie ein stabiler Cache-Präfix über die Turns.
    const userPreamble = `${buildBookChatPreContext(preContext?.hits || [], preContextStatus(preContext, { enabled: embOn }), { toolNames })}\n\n=== FRAGE ===`;
    // Aussenwelt-Regel an den stabilen Block 1 (gecacht): der Buch-Chat hat keine
    // Web-Suche und verweist auf den Recherche-Chat; mit Schreibrecht zusätzlich der
    // Verweis auf den Ideen-Chat für Änderungen an bestehenden Ideen.
    if (systemPrompt[0]?.text) {
      systemPrompt[0] = { ...systemPrompt[0], text: `${systemPrompt[0].text}\n\n${buildBookChatOutsideWorldRule(toolNames)}${ideenAllowed ? `\n${BOOK_CHAT_IDEEN_CHAT_RULE}` : ''}` };
    }
    logger.info(`Werkzeugsatz: ${toolSet} (${tools.length} Werkzeuge${unavailable.length ? `, ohne Daten/Endpunkt: ${unavailable.join(', ')}` : ''}), max ${maxToolIter} Iterationen, Provider=${provider}/${providerClass(provider, { userEmail })}.`);
    logger.info(`System-Prompt: ${systemPrompt.reduce((n, b) => n + (b.text?.length || 0), 0)} Zeichen `
      + `(Figuren: ${figuren.length}, Block-Deckel ${figurenMaxChars} Zeichen; `
      + `Welt-Fakten: ${welt ? `${welt.fakten.length}${welt.scanned ? '' : ' (Index nicht erhoben)'}` : 'aus'}, `
      + `Deckel ${weltfaktenMaxChars} Zeichen), Input-Budget ${aiCfg.inputBudgetChars} Zeichen.`);
    return {
      systemPrompt,
      tools,
      maxToolIter,
      tokenBudget: _bookChatTokenBudget(aiCfg),
      ...limits, // toolResultCap, maxToolsPerRound, roundResultCapChars, inputTokenCap
      userPreamble,
      cacheHistory: true,
      forceFinalInstruction: BOOK_CHAT_FORCE_FINAL_INSTRUCTION,
      inputCapInstruction: BOOK_CHAT_BUDGET_FINAL_INSTRUCTION,
      // propose_idee/propose_recherche sammeln nur: kein Runden-Deckel, laufen auch
      // neben final_answer und im Synthese-Turn.
      collectTools: ideenAllowed ? ['propose_idee', 'propose_recherche'] : ['propose_recherche'],
      ctx: {
        ...toolCtx,
        jobSignal,
        offeredTools,
        // Strukturierte Kürzung in executeTool auf denselben Deckel wie der harte
        // Schnitt im Loop — sonst schneidet der Loop mitten in ein JSON-Ergebnis.
        resultCapChars: limits.toolResultCap,
        // final_answer: validierte Zitate (Fussnoten), Recherche-Hinweis.
        citations: null,
        recherche: null,
        // propose_idee sammelt hier (idee_create, routes/jobs/idee-create-proposal.js).
        proposals: [],
        ideenAllowed,
        // Welcher Werkzeugsatz lief — landet in context_info (Kosten-Diagnose:
        // ein Slim-Lauf beantwortet manche Frage nicht, das muss sichtbar sein).
        toolSet, toolsOffered: tools.length,
        // Ohne Figuren-Werkzeuge fehlt die Komplettanalyse des Buchs (Figuren,
        // Szenen, Zeitleiste, Orte): die Karte rät dann, sie laufen zu lassen.
        komplettMissing: unavailable.includes('list_figures'),
        // generate_image-Tool sammelt hier {image_id, prompt, mime}; nach dem Loop
        // in context_info.images persistiert (Frontend-Anzeige im Verlauf).
        images: [],
        // Input-Budget des effektiven Providers — list_chapters leitet daraus ab,
        // ob das ganze Buch in den Kontext passt (Voll-Lektüre statt Stichwort-Raten).
        inputBudgetChars: aiCfg.inputBudgetChars,
        // Erst-Kontext-Kennzahlen für context_info (Frontend-Plakette + Kosten-Diagnose).
        preContext: preContext
          ? { count: preContext.hits.length, chars: preContext.chars }
          : null,
        // Abschnitte des Erst-Kontexts: Suchraum für Belege aus dem Antworttext.
        preContextPageIds: (preContext?.hits || []).filter(h => h.kind === 'page').map(h => h.entity_id),
        // «Nochmals mit ganzem Buch» prüft buildContextInfo erst nach dem Lauf und nur
        // nach einem Deckel-Abbruch — nur dann bietet die Karte den Knopf an.
        fullCheck: { bookId: session.book_id, userEmail, aiCfg, messageLen: message.length },
      },
    };
  },

  executeTool: (name, input, ctx) => _executeBookChatTool(name, input, ctx),

  // final_answer mit Zitat-Validierung (Beweisspur, nicht blockierend).
  consumeFinalAnswer: ({ finalUse, ctx, toolLog, iterNum, logger }) =>
    _consumeFinalAnswer(finalUse, ctx, toolLog, iterNum, logger),

  parseFinal: (finalText, logger) => {
    const { antwort, fallback } = _parseChatResponse(finalText);
    if (fallback) logger.warn('Agent-Antwort kein valides JSON – Rohtext (gesäubert) wird gespeichert.');
    return antwort;
  },

  buildContextInfo: (args) => _bookChatContextInfo(args),

  buildSummary: ({ sessionId, toolLog, rounds }) =>
    `Agent session=${sessionId}, ${toolLog.length} Tool-Calls, ${rounds} Runden`,

  // Endpunkt/Modell sprechen kein Tool-Protokoll (400/404/422 mit Tool-Bezug, oder
  // `ai.openai-compat.tools=false` waehrend der Job schon lief): statt den Job zu
  // verlieren, dieselbe Frage klassisch beantworten. Greift nur, solange nichts
  // persistiert wurde — der Fehler kann ausschliesslich am callAIWithTools auftreten,
  // und der liegt vor jedem Schreibpfad.
  fallbackJob: runBookChatJob,
});

module.exports = { runBookChatJobAgent, _retrievalQuery: retrievalQuery, _buildCitations, _consumeFinalAnswer, _bookChatTokenBudget, _executeBookChatTool, _bookChatContextInfo, FULL_RETRY_STOPS };
