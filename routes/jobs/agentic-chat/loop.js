'use strict';
// Geteilter agentischer Chat-Loop (Tool-Use), genutzt von Buch-, Recherche-, Plot-
// und Ideen-Chat. `makeAgenticChatJob(config)` liefert die `runXxxJob`-Funktion;
// die Chats teilen Loop, Token-Accounting, erzwungenen Synthese-Turn und
// Persistenz-Tail. Die chat-spezifischen Achsen (Provider, Tools, System-Prompt,
// Tool-Executor, final_answer-Auswertung, context_info, Abschluss-Payload)
// kommen als Callbacks aus der Config — analog zu makeChatMethods
// (public/js/chat/chat-base.js) im Frontend.
//
// config = {
//   startLabel, errLabel,                  // Log-Beschriftung ('Agent' / 'Recherche-Chat')
//   callProvider,                          // 7. Arg von callAIWithTools (undefined = ALS/global, 'claude' = erzwungen)
//   resolveProvider(userEmail, logger),    // effektiver Provider-String; darf setContext-Overrides setzen
//   jobType,                               // Job-Typ des Chats ('book-chat' …) — wählt die Modellstufe (shared/model-tier.js)
//   effortSettingKey?,                     // App-Setting mit dem Claude-Effort dieses Chats (helpers.js#applyChatEffort)
//   validate({ userEmail }),               // optional, läuft im try → wirft via i18nError (z.B. Claude-only-Guard)
//   loadSession(sessionId, userEmail),     // Session-Row (inkl. book_name) oder null
//   route(args) (opt-in),                  // vor prepare: darf eine andere Modellstufe binden; Ergebnis geht als `route` an prepare
//   prepare(args) → { systemPrompt, tools, maxToolIter, tokenBudget, toolResultCap?, forceFinalInstruction, ctx,
//                     stopBeforeRound?, inputTokenCap?, inputCapInstruction? }
//     args enthält u.a. `provider` (der eben aufgelöste), `message` (die aktuelle Userfrage, davor
//     offene Fragen der letzten Stunde als Klartext — shared/queries.js#splitCurrentTurn) und `history` (bisheriger
//     Verlauf ohne die aktuelle Frage) — der Buch-Chat zieht daraus seinen
//     semantischen Erst-Kontext, bevor der Loop startet.
//     Die Werkzeugliste bleibt über alle Runden dieselbe: sie steht vorn im
//       Prompt-Cache (ein Wechsel schreibt den ganzen Präfix neu), und Thinking-Blöcke
//       sind an den unveränderten Gesprächsanfang gebunden. Einzige Ausnahme ist der
//       Synthese-Turn: er darf keine serverseitigen Werkzeuge (Anthropic-`web_search`)
//       mehr nutzen — sonst hielte der Web-Such-Deckel nicht. Wie, entscheidet
//       helpers.js#synthesisToolPlan (tool_removal oder verkürzte Liste).
//     Was `tools` enthält, ist der angebotene Satz: ein tool_use mit einem anderen
//       Namen wird nicht ausgeführt (./run-tools.js), in jedem Chat gleich.
//     stopBeforeRound({ iter, webSearches }) → stopReason-String oder null (opt-in):
//       vor jeder weiteren Runde gefragt; ein String beendet die Recherche und führt
//       in den Synthese-Turn (Recherche-Chat: Web-Such-Gesamtdeckel → 'web_cap').
//     roundStatus({ iter, webSearches, unrunSearches }) → Text oder null (opt-in): nach
//       jeder Werkzeug-Runde als Text-Block hinter die tool_results gehängt (Recherche-
//       Chat: Web-Suchen bisher/übrig, nicht ausgeführte Suchen dieser Runde). Steht im Verlaufsende, bricht den Cache-Präfix nicht.
//     inputTokenCap: Kosten-Deckel — kumulierte Input-Tokens pro Antwort. Erreicht,
//       läuft statt weiterer Runden der erzwungene Synthese-Turn (mit
//       inputCapInstruction ?? forceFinalInstruction). 0/undefined = aus.
//     toolResultCaps (opt-in): { werkzeugName: Zeichen } — eigener Ergebnis-Deckel für
//       einzelne Werkzeuge statt toolResultCap (Recherche-Chat: read_web_page, dessen
//       Aufrufe der Handler selbst zählt und der darum mehr Platz pro Ergebnis verträgt).
//       Reicht der Rest des Rundenbudgets nicht mehr für diesen Deckel, wird der Aufruf
//       nicht ausgeführt (Fehler-Result wie beim Rundendeckel) statt hart geschnitten.
//     maxToolsPerRound / roundResultCapChars (opt-in): Deckel pro Runde — Zahl der
//       ausgeführten Werkzeug-Aufrufe bzw. Summe der Ergebnis-Zeichen. Überzählige
//       Aufrufe bekommen ein Fehler-tool_result (Paarung tool_use↔tool_result bleibt
//       gültig), statt auszufallen. Ohne Angabe: kein Deckel.
//     collectTools (opt-in): Set der Werkzeuge, die nur sammeln (propose_*). Sie
//       zählen nicht gegen maxToolsPerRound und laufen auch im Synthese-Turn — ein
//       Vorschlag neben final_answer geht nicht verloren (./run-tools.js).
//     answerBesideCollect (opt-in): ausführlicher Text neben gelungenen Vorschlägen ist
//       die Antwort (./leaked-calls.js#besideFinal), statt nochmals geschrieben zu werden.
//     parallelTools (opt-in): Set der Netz-Werkzeuge, die gleichzeitig laufen dürfen
//       (./run-tools.js).
//     readOnlyTools (opt-in): weitere reine Lese-Werkzeuge neben dem Katalog
//       (READ_ONLY_TOOLS) — sie laufen in einer final_answer-Runde nicht.
//     userPreamble (opt-in): Text, der der aktuellen Frage in DERSELBEN User-Nachricht
//       vorangestellt wird (Buch-Chat: Erst-Kontext). Pro Frage wechselnder Kontext
//       gehört hierhin statt in den System-Prompt, sonst bricht er den Cache-Präfix
//       für Werkzeuge + System + Historie. Persistiert wird nur die Frage.
//     cacheHistory (opt-in): Cache-Breakpoint auf das Ende der Historie, damit der
//       nächste Turn Werkzeuge + System + Verlauf aus dem Cache liest (nur Claude).
//     webStats(ctx) (opt-in) → { searches, queries, results } | null: Websuchen, die
//       ein eigener Werkzeug-Handler gemacht hat (Recherche-Chat über SearXNG). Sie
//       zählen in stopBeforeRound, context_info und Zusammenfassung mit, aber nicht
//       in die Kosten: bezahlt sind nur Anthropics serverseitige Suchen (state.*).
//   executeTool(name, input, ctx),
//   consumeFinalAnswer({ finalUse, ctx, toolLog, iterNum, logger }) → finalText (JSON-String),
//   parseFinal(finalText, logger, ctx) → antwort-String,
//   collectedProposals?(ctx) → Array, collectFromFinal?({ finalUse, ctx }) — Nachfrage bei
//     angekündigtem, nie abgegebenem Vorschlag (./proposal-followup.js; Default ctx.proposals),
//   buildContextInfo({ toolLog, iter, rounds, webSearches, webResults, webQueries, citedUrls, ctx, stopReason, costUsd, antwort, logger }) → object (oder Promise),
//     rounds: Provider-Calls dieser Antwort (Werkzeug-Runden + Synthese) — die Zahl für `iterations`.
//     webSearches/webResults/webQueries: Server-Tool-Suchen + webStats zusammen.
//     stopReason: 'final_answer' | 'prose' | 'max_iter' | 'input_cap' | 'context_budget'
//       | 'empty_tool_turn' | 'refusal' | 'truncated_round' | Wert aus stopBeforeRound
//       (truncated_round: eine Werkzeug-Runde endete am Output-Deckel — ihre Aufrufe
//       verfallen, die Antwort kommt aus der Synthese über das bisher Gesammelte.
//       Eine abgeschnittene Synthese bleibt ein Job-Fehler.)
//       (context_budget: Kontextfenster-Schutz — die Runde, die das Budget sprengen
//       würde, wird nicht mehr ausgeführt; Antwort aus der erzwungenen Synthese.
//       refusal: ein Sicherheits-Klassifikator lehnte ab — gespeichert wird der
//       Hinweis REFUSAL_MARKER, Teil-Output und Werkzeuge der Runde verfallen.)
//     citedUrls:  URLs der API-Belege eines Prosa-Abschlusses, in Zitierfolge (sonst [])
//     costUsd:    Kosten dieser Antwort (lib/pricing, 0 für Nicht-Claude)
//   buildCompletePayload?({ base, ctx }) → object (default: base),
//   buildSummary({ session, sessionId, toolLog, iter, rounds, webSearches, ctx }) → string,
//   fallbackJob?(jobId, sessionId, userMsgId, message, userEmail),
//     optional: uebernimmt den Job, wenn der Provider kein Tool-Protokoll spricht
//     (Fehler-Code AI_TOOLS_UNSUPPORTED). Der Buch-Chat haengt hier seinen
//     klassischen Pfad ein — ein Endpunkt, der Function-Calling ablehnt, kostet
//     dann keine Antwort, sondern nur den agentischen Mehrwert. Nur solange noch
//     KEIN Provider-Call geantwortet hat: mitten im Lauf hiesse der Rueckfall, die
//     bezahlten Runden wegzuwerfen und eine zweite Antwort auf anderem Weg zu bauen.
// }
//
// Fehlerpfade: ein Provider-Fehler (auch im Synthese-Turn) endet als Job-Fehler mit
// i18n-Meldung — nie als gespeicherte Platzhalter-Antwort. Was bis dahin verbraucht
// wurde, landet trotzdem im Kosten-Ledger (recordChatLedgerEntry).

// Spät gebunden (ai.callAIWithTools statt Destructuring): der Loop-Unit-Test ersetzt
// den Provider-Call am Modul-Export.
const ai = require('../../../lib/ai');
const { getContextConfigFor } = ai;
const { costUsd } = require('../../../lib/pricing');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  jobAbortSignal, bindJobTier, splitCurrentTurn, getPrompts, aiTruncatedError,
} = require('../shared');
const { recordChatLedgerEntry } = require('../../../db/cost-ledger');
const { bookOnFailure } = require('../../../lib/ai/partial-usage');
const { insertAssistantMessage } = require('../../../db/chat-sessions');
const { generateSessionTitle } = require('../chat-title');
const {
  buildAgenticHistory, REFUSAL_MARKER, EMPTY_ANSWER_MARKER, _ensureNonEmptyFinal,
} = require('./history');
const { makeFinalizer } = require('./leaked-calls');
const { makeProposalFollowup } = require('./proposal-followup');
const { splitServerProse } = require('./server-prose');
const { stripHistoryNote } = require('../../../lib/chat-history-note');
const { swissSpellingForBook, swissChatOutput } = require('../../../lib/swiss-spelling-book');
const {
  _defaultModelFor, _estimateTokens, _fitMessagesToBudget, _synthesisError, applyChatEffort,
  _synthesisRequestMessages, _roundAssistantTurn, synthesisToolPlan, makePhaseStatus, appendBeforeRemoval, mergeWebStats,
} = require('./helpers');
const { makeToolRunner } = require('./run-tools');
const { READ_ONLY_TOOLS } = require('../chat-tools');
const { makeSafeToolView, serverToolDigest } = require('./tool-view');
const { makeRunLog, persistFailedRun } = require('./run-log');
const { throwIfAborted } = require('../../../lib/abort.js');

function makeAgenticChatJob(config) {
  return async function runAgenticChatJob(jobId, sessionId, userMsgId, message, userEmail) {
    const logger = makeJobLogger(jobId);
    const provider = config.resolveProvider(userEmail, logger);
    bindJobTier(config.jobType, provider, logger);
    const effort = applyChatEffort(provider, config.effortSettingKey);
    let aiCfg = getContextConfigFor(provider);
    const state = {
      totalTokIn: 0, totalTokOut: 0,
      totalCacheRead: 0, totalCacheCreation: 0, totalCacheCreation1h: 0,
      genMs: 0, lastModel: null, webSearches: 0, webResults: [], webQueries: [], unrunSearches: [], rounds: 0,
    };
    // Verbrauch des Laufs für Job-Status, Kosten, Nachricht und Ledger.
    const usage = () => ({
      tokensIn: state.totalTokIn, tokensOut: state.totalTokOut,
      cacheReadIn: state.totalCacheRead, cacheCreationIn: state.totalCacheCreation,
      cacheCreation1hIn: state.totalCacheCreation1h, webSearches: state.webSearches,
    });
    let session = null;
    let persisted = false;
    // Lauf-Protokoll (./run-log.js) — ausserhalb des try, damit ein gescheiterter Lauf seinen Teil-Verlauf behält.
    const runLog = makeRunLog({ jobId, updateJob });
    const { toolLog, rounds, counters, publishLive } = runLog;
    // Rückfall auf den klassischen Pfad nur, solange kein Call geantwortet hat.
    let fallbackAllowed = true;
    try {
      if (config.validate) config.validate({ userEmail });
      updateJob(jobId, { statusText: 'job.phase.preparing', progress: 5 });

      session = config.loadSession(sessionId, userEmail);
      if (!session) throw i18nError('job.error.sessionNotFound');
      logger.info(`Start (${config.startLabel}): «${session.book_name || '-'}» session=${sessionId}, msg-len=${message.length}${effort ? `, effort=${effort}` : ''}`);

      const jobSignal = jobAbortSignal(jobId);
      // `turn`: die aktuelle Frage, davor gekennzeichnet die unbeantworteten der letzten
      // Stunde (abgebrochener Lauf); `turnText` dieselben ohne Kennzeichnung für Suche und Titel.
      const { buildPendingTurn, proposalFollowupInstruction } = await getPrompts(userEmail);
      const { history: historyWithoutLast, turn, text: turnText } = splitCurrentTurn(buildAgenticHistory(session.id), message,
        { sessionId: session.id, formatTurn: buildPendingTurn });
      // Optional: Stufe und Deckel je Frage (Recherche-Chat, research-chat-triage.js); null = unverändert.
      const route = config.route ? await config.route({ jobId, session, userEmail, provider, message: turnText, history: historyWithoutLast, logger, signal: jobSignal }) : null;
      if (route) aiCfg = getContextConfigFor(provider);
      const prep = await config.prepare({ route, session, userEmail, provider, aiCfg, logger, jobSignal, message: turnText, userMsgId, history: historyWithoutLast });
      const { systemPrompt, tools, maxToolIter, tokenBudget, forceFinalInstruction, ctx } = prep;
      const toolResultCap = prep.toolResultCap ?? Infinity;
      const toolResultCaps = prep.toolResultCaps || {};
      const capFor = (name) => (Number(toolResultCaps[name]) > 0 ? Number(toolResultCaps[name]) : toolResultCap);
      const inputTokenCap = Number(prep.inputTokenCap) > 0 ? Number(prep.inputTokenCap) : Infinity;
      const maxToolsPerRound = Number(prep.maxToolsPerRound) > 0 ? Number(prep.maxToolsPerRound) : Infinity;
      const roundResultCap = Number(prep.roundResultCapChars) > 0 ? Number(prep.roundResultCapChars) : Infinity;
      const collectTools = new Set(prep.collectTools || []);
      const isReadOnly = (name) => READ_ONLY_TOOLS.has(name) || !!prep.readOnlyTools?.has?.(name);
      const estimate = (msgs) => _estimateTokens(systemPrompt, tools, msgs, aiCfg.charsPerToken);
      // Alle Websuchen dieses Laufs: Anthropics Server-Tool (state.*) plus die eines
      // eigenen Handlers (prep.webStats). Ein Lauf nutzt einen der beiden Wege.
      const allWeb = () => mergeWebStats(state, prep.webStats && prep.webStats(ctx));

      // Historie: optional mit Cache-Breakpoint am Ende (lib/ai/claude.js wertet die
      // Markierung aus, die übrigen Provider ignorieren sie). Erst-Kontext o.ä. steht
      // als eigener Textblock VOR der Frage in derselben Nachricht.
      const history = prep.cacheHistory && historyWithoutLast.length
        ? [...historyWithoutLast.slice(0, -1), { ...historyWithoutLast.at(-1), cacheBreakpoint: true }]
        : historyWithoutLast;
      const currentUser = prep.userPreamble
        ? { role: 'user', content: [{ type: 'text', text: `${prep.userPreamble}\n\n` }, { type: 'text', text: turn }] }
        : { role: 'user', content: turn };
      let messages = [...history, currentUser];

      // Token-Summen fortschreiben + UI mit echten Provider-Zahlen nachziehen
      // (onProgress liefert nur eine chars-basierte Schätzung über Text und
      // Werkzeug-Eingaben, ohne Denk-Tokens). Serverseitige Web-Suchen: runLog.serverWeb.
      const accumulate = (result) => {
        state.totalTokIn  += result.tokensIn;
        state.totalTokOut += result.tokensOut;
        state.totalCacheRead       += (result.cacheReadIn || 0);
        state.totalCacheCreation   += (result.cacheCreationIn || 0);
        state.totalCacheCreation1h += (result.cacheCreation1hIn || 0);
        if (result.genDurationMs) state.genMs += result.genDurationMs;
        if (result.model) state.lastModel = result.model;
        runLog.serverWeb(result, state);
        const digest = serverToolDigest(result.rawContentBlocks);
        if (digest) logger.info(`Server-Werkzeuge Runde ${state.rounds}: ${digest.line}`);
        // webSearches: endJobRun schreibt job.webSearches nach job_runs (Job-Statistik).
        // Nur die bezahlten Server-Suchen, wie chat_messages.web_searches.
        updateJob(jobId, usage());
      };

      // Die Denk-Zusammenfassung (`note`) bleibt ungenutzt: ihre Sprache steuert die
      // App nicht. Den Zwischenstand liefert der Satz neben den Aufrufen. Die Denkphase
      // selbst (`thinking`) steht in der Statuszeile (helpers.js#makePhaseStatus).
      const phaseStatus = makePhaseStatus((u) => updateJob(jobId, u));
      const onProgress = ({ chars, tokIn, thinking }) => {
        const updates = {};
        if (tokIn > 0)  updates.tokensIn  = state.totalTokIn + tokIn;
        if (chars > 0)  updates.tokensOut = state.totalTokOut + Math.floor(chars / aiCfg.charsPerToken);
        phaseStatus.apply(updates, { chars, thinking });
        if (Object.keys(updates).length) updateJob(jobId, updates);
      };

      // `synthesis`: abgeschnittene Antwort ist ein Fehler (es gibt keinen weiteren
      // Turn). In einer Werkzeug-Runde entscheidet der Loop selbst (truncated_round).
      const call = async (msgs, { synthesis = false } = {}) => {
        const callTools = synthesis ? synthTools : tools;
        const t0 = Date.now();
        citedUrls = []; // Belege gelten nur für den Text derselben Runde
        // Synthese: `final_answer` verlangen. openai-compat erzwingt es als benanntes
        // tool_choice (gleiche Werkzeugliste → gleicher Präfix); Claude ignoriert es,
        // dort steuert allein die Anweisung (siehe Synthese-Turn unten).
        const forceTool = synthesis && callTools.some(t => t?.name === 'final_answer') ? 'final_answer' : null;
        const result = await bookOnFailure(() => ai.callAIWithTools(msgs, systemPrompt, callTools, onProgress, undefined, jobSignal, config.callProvider, forceTool ? { forceTool } : undefined), accumulate);
        fallbackAllowed = false;
        lastTurn = { messages: [...msgs], result };
        state.rounds++;
        accumulate(result);
        providerStops.push(result.stopReason || '-');
        const note = runLog.round(result, { iter: state.rounds, durationMs: Date.now() - t0, synthesis });
        // Während die Werkzeuge der Runde laufen: «Werkzeuge 2/6 · Ich prüfe …».
        if (note) updateJob(jobId, { statusText: 'job.phase.agentNote', statusParams: { current: state.rounds, total: maxToolIter, note } });
        if (result.truncated && synthesis) throw aiTruncatedError(aiCfg.maxTokensOut, state.totalTokIn, state.totalTokOut);
        return result;
      };

      const providerStops = [];
      let lastTurn = null; // Request + Antwort des letzten Calls (Nachfrage)
      // Synthese ohne serverseitige Werkzeuge (siehe Kopfkommentar).
      const { synthTools, removalMessage } = synthesisToolPlan(tools, !!ai.providerSupportsToolRemoval?.(provider));
      // Lesbare Sicht pro Aufruf (Werkzeug-Verlauf im UI).
      const toolView = makeSafeToolView(ctx, logger);
      let finalText = null;
      let stopReason = null;
      let iter = 0;
      // Prosa-Abschluss: Text ohne Zwischenstände, Belege der API als Marker (./server-prose.js).
      let citedUrls = [];
      const prose = (result) => {
        const p = splitServerProse(result, state.webResults);
        return ({ citedUrls } = p);
      };

      // Ablehnung (stop_reason `refusal`): Hinweis speichern, Teil-Output verwerfen.
      const refusalFinal = (result) => {
        const cat = result.stopDetails?.category || '-';
        logger.warn(`Ablehnung durch Sicherheits-Klassifikator (Kategorie ${cat}) nach ${state.rounds} Runde(n) – Hinweis statt Antwort.`);
        return JSON.stringify({ antwort: REFUSAL_MARKER });
      };

      // Werkzeuge einer Runde ausführen (./run-tools.js). Auch in der final_answer-
      // Runde: Seiteneffekte in ctx (propose_research_item, generate_image) dürfen
      // nicht verloren gehen, nur weil das Modell in derselben Runde schon abschliesst.
      // Reine Lese-Werkzeuge laufen dort nicht — ihr Ergebnis läse niemand mehr.
      const runTools = makeToolRunner({
        executeTool: config.executeTool, ctx,
        offered: new Set(tools.map(t => t?.name).filter(Boolean)),
        caps: { maxToolsPerRound, roundResultCap, toolResultCaps, capFor, collectTools, parallelTools: new Set(prep.parallelTools || []) },
        toolLog, toolView, logger, jobSignal, publishLive, counters,
      });
      const skipLog = (tu, iterNum, errorKey) => runLog.skip(tu, iterNum, errorKey);
      const runFinalRoundTools = async (others, iterNum) => {
        const run = others.filter(tu => !isReadOnly(tu.name));
        for (const tu of others) if (isReadOnly(tu.name)) skipLog(tu, iterNum, 'chat.toolError.finalRound');
        if (run.length) await runTools(run, iterNum);
        else if (others.length) publishLive();
      };

      const { consumeFinal, proseFinal, besideFinal } = makeFinalizer({
        tools, collectTools, runTools, skipLog, logger, answerBesideCollect: prep.answerBesideCollect,
        consumeFinalAnswer: (finalUse, iterNum) => config.consumeFinalAnswer({ finalUse, ctx, toolLog, iterNum, logger }),
      });

      for (iter = 0; iter < maxToolIter; iter++) {
        throwIfAborted(jobSignal);
        phaseStatus.set({
          statusText: 'job.phase.agentTools',
          statusParams: { current: iter + 1, total: maxToolIter },
          progress: Math.min(90, 10 + iter * 12),
        }, { statusText: 'job.phase.agentThinking', statusParams: { current: iter + 1, total: maxToolIter } });

        if (iter > 0 && prep.stopBeforeRound) {
          const hookStop = prep.stopBeforeRound({ iter, webSearches: allWeb().searches });
          if (hookStop) {
            logger.info(`Recherche beendet vor Runde ${iter + 1} (${hookStop}) – erzwinge Synthese.`);
            stopReason = hookStop;
            break;
          }
        }
        // Kontextfenster-Schutz VOR dem Call: die angehängten Werkzeug-Ergebnisse der
        // Vorrunde können den Prompt über das Budget heben. Dann nicht mehr recherchieren,
        // sondern aus dem Gesammelten synthetisieren (der Synthese-Turn kürzt bei Bedarf).
        if (iter > 0) {
          const est = estimate(messages);
          if (est > tokenBudget) {
            logger.warn(`Kontext-Budget würde überschritten (geschätzt ${est}/${tokenBudget} Input-Tokens) – erzwinge Synthese.`);
            stopReason = 'context_budget';
            break;
          }
        }
        const result = await call(messages);

        if (result.stopReason === 'refusal') {
          finalText = refusalFinal(result);
          stopReason = 'refusal';
          break;
        }

        // Am Output-Deckel abgeschnitten: Aufrufe und Text dieser Runde sind
        // unvollständig und verfallen. Statt den Lauf zu verlieren, antwortet die
        // Synthese aus dem bisher Gesammelten (die Runde ist bezahlt und gebucht).
        if (result.truncated) {
          logger.warn(`Runde ${state.rounds} am Output-Deckel abgeschnitten (${aiCfg.maxTokensOut} Tokens, ${(result.toolUses || []).length} Aufruf(e) verworfen) – erzwinge Synthese.`);
          runLog.skipAll(result.toolUses, iter + 1, 'chat.toolError.truncatedRound');
          stopReason = 'truncated_round';
          break;
        }

        // Serverseitiges Werkzeug (Anthropic-Web-Suche) hat den Turn pausiert: den
        // bisherigen Assistant-Inhalt zurückspielen, dann setzt die API fort. Kein
        // Abschluss — die Runde zählt aber gegen den Iterationsdeckel.
        if (result.stopReason === 'pause_turn') {
          messages.push({ role: 'assistant', content: result.rawContentBlocks });
          if (state.totalTokIn >= inputTokenCap) { stopReason = 'input_cap'; break; }
          continue;
        }

        const toolUses = result.stopReason === 'tool_use' ? (result.toolUses || []) : [];
        // final_answer zuerst auswerten — auch eine Runde über dem Kontext-Budget
        // liefert damit ihre fertige Antwort aus, statt sie zu verwerfen. Ein
        // final_answer mit kaputtem Argument-JSON ist KEINE Antwort (input wäre {}):
        // er läuft unten als fehlgeschlagenes Werkzeug, das Modell ruft ihn neu.
        const finalUse = toolUses.find(tu => tu.name === 'final_answer' && !tu.parseError);
        if (finalUse) {
          const others = toolUses.filter(tu => tu.name !== 'final_answer');
          await runFinalRoundTools(others, iter + 1);
          finalText = await consumeFinal(finalUse, iter + 1);
          stopReason = 'final_answer';
          break;
        }

        // Kein Werkzeug-Aufruf: Prosa statt final_answer IST die Antwort
        // (./leaked-calls.js; dort auch Aufrufe, die als Text ausgeschrieben sind).
        // Auch stop_reason `tool_use` ohne einen einzigen Block endet hier: ein leeres
        // tool_result-Array wäre in der Folgerunde eine leere User-Nachricht (400).
        if (!toolUses.length) {
          const { text, unfinished } = prose(result);
          const emptyTurn = result.stopReason === 'tool_use' || unfinished;
          if (unfinished) {
            logger.warn('Nach der letzten Server-Suche kam kein Text – nur Zwischenstände, erzwinge Synthese.');
            messages.push({ role: 'assistant', content: result.rawContentBlocks }); // die Synthese braucht die Treffer
          } else if (emptyTurn) {
            logger.warn(`stop_reason=tool_use ohne Werkzeug-Aufruf (Blöcke: ${(result.rawContentBlocks || []).map(b => b?.type).join(',') || '-'}) – kein Werkzeug-Turn.`);
          }
          ({ finalText, stopReason } = await proseFinal(text, iter + 1));
          if (finalText == null && emptyTurn) stopReason = 'empty_tool_turn';
          else if (finalText == null && stopReason === 'prose') finalText = '';
          break;
        }

        // Kontext-Budget überschritten: Runde nicht mehr ausführen (ihre Ergebnisse kämen
        // obendrauf), sondern Synthese. Ihr Text ist Erzählung, keine Antwort.
        const promptTokens = result.promptTokensIn ?? result.tokensIn;
        if (promptTokens > tokenBudget) {
          logger.warn(`Context-Budget überschritten (${promptTokens}/${tokenBudget} Input-Tokens) – erzwinge Synthese.`);
          runLog.skipAll(toolUses, iter + 1, 'chat.toolError.contextBudget');
          stopReason = 'context_budget';
          break;
        }

        // Tool-Use: alle tool_uses ausführen, als user-tool_result anhängen.
        messages.push({ role: 'assistant', content: _roundAssistantTurn(result.rawContentBlocks, logger) });
        const toolResults = await runTools(toolUses, iter + 1);
        const beside = await besideFinal(toolUses, toolResults, prose(result).text || '', iter + 1);
        if (beside) { ({ finalText, stopReason } = beside); break; }
        const status = prep.roundStatus ? prep.roundStatus({ iter: iter + 1, webSearches: allWeb().searches, unrunSearches: state.unrunSearches }) : null;
        messages.push({ role: 'user', content: status ? [...toolResults, { type: 'text', text: status }] : toolResults });

        // Kosten-Deckel: die Ergebnisse dieser Runde sind bezahlt und hängen an —
        // daraus synthetisieren, statt eine weitere Recherche-Runde zu starten.
        if (state.totalTokIn >= inputTokenCap) {
          logger.warn(`Input-Deckel pro Antwort erreicht (${state.totalTokIn}/${inputTokenCap} Tokens) – erzwinge Synthese.`);
          stopReason = 'input_cap';
          break;
        }
      }

      if (finalText == null) {
        // Iterationen erschöpft (oder ein Deckel erreicht), ohne dass final_answer
        // gerufen wurde. Statt mit Fehler aufzugeben: ein erzwungener Synthese-Turn
        // aus den gesammelten tool_results. Die Werkzeugliste bleibt dabei dieselbe —
        // eine auf final_answer verkürzte Liste änderte den vordersten Cache-Block
        // (der grösste Call des Laufs liefe ohne Cache) und den Präfix, an den die
        // Thinking-Blöcke der Runden gebunden sind. Die Anweisung steuert; erzwungenes
        // tool_choice lehnen Opus 5.5 & Co. ab, nur openai-compat bekommt es (`forceTool`).
        // Ruft das Modell trotzdem ein Werkzeug: «nicht ausgeführt» und eine zweite Chance.
        if (!stopReason) {
          stopReason = 'max_iter';
          logger.warn(`Max-Iterationen (${maxToolIter}) erreicht – erzwinge Synthese aus dem bereits gesammelten Kontext.`);
        }
        phaseStatus.set({ statusText: 'job.phase.agentSynthesize', progress: 92 }, { statusText: 'job.phase.aiThinking' });
        const budgetStop = stopReason === 'input_cap' || stopReason === 'context_budget';
        const instruction = budgetStop ? (prep.inputCapInstruction ?? forceFinalInstruction) : forceFinalInstruction;
        // Präfix-Änderung gegenüber den Runden: Server-Werkzeuge aus der Liste genommen
        // oder Ergebnisse gekürzt → die Synthese schickt keine Denkblöcke mit
        // (helpers.js). Ein tool_removal hängt hinten an und ändert den Präfix nicht.
        let prefixEdited = synthTools.length !== tools.length;
        const fitToBudget = (msgs) => {
          const fit = _fitMessagesToBudget(msgs, estimate, tokenBudget, aiCfg.charsPerToken);
          if (fit.trimmed) prefixEdited = true;
          if (fit.trimmed) logger.warn(`Synthese-Turn: Werkzeug-Ergebnisse aufs Kontext-Budget gekürzt (${fit.rounds} Runde(n)${fit.webDropped ? `, ${fit.webDropped} Websuche(n) ohne Trefferliste` : ''}).`);
          return fit.messages;
        };
        messages = fitToBudget(appendBeforeRemoval(messages, { role: 'user', content: instruction }, removalMessage));
        const synthCall = async () => {
          try {
            const req = _synthesisRequestMessages(messages, { edited: prefixEdited });
            if (req.thinkingStripped || req.removedOpen) logger.info(`Synthese-Turn: ${req.thinkingStripped} Denkblock/-blöcke und ${req.removedOpen} offene Server-Suche(n) aus dem Request genommen (Präfix geändert).`);
            return await call(req.messages, { synthesis: true });
          } catch (e) {
            if (e.name === 'AbortError') throw e;
            logger.warn(`Synthese-Turn fehlgeschlagen: ${e.message}`);
            throw _synthesisError(e);
          }
        };
        // Keine Antwort: Werkzeug-Aufruf statt final_answer, oder ein pausierter Turn
        // (pause_turn) — dessen Text ist Zwischenstand, nie die Antwort.
        const noAnswer = (r) => r.stopReason !== 'refusal'
          && !(r.toolUses || []).some(tu => tu.name === 'final_answer')
          && (r.stopReason === 'pause_turn' || (r.toolUses || []).length > 0);
        let result = await synthCall();
        let others = (result.toolUses || []).filter(tu => tu.name !== 'final_answer');
        if (noAnswer(result)) {
          logger.warn(`Synthese-Turn: keine Antwort (stop=${result.stopReason || '-'}${others.length ? `, Werkzeug-Aufruf ${others.map(tu => tu.name).join(', ')}` : ''}) – nicht ausgeführt, zweiter Versuch.`);
          if (others.length) {
            // Sammel-Werkzeuge (Vorschläge) laufen auch hier — sie kosten nichts und
            // sind oft genau das, was die Synthese abgeben will. Alles andere nicht.
            const collected = others.filter(tu => collectTools.has(tu.name));
            const collectedResults = collected.length ? await runTools(collected, state.rounds) : [];
            const byId = new Map(collectedResults.map(r => [r.tool_use_id, r]));
            messages.push({ role: 'assistant', content: result.rawContentBlocks });
            messages.push({ role: 'user', content: [
              ...others.map((tu) => {
                if (byId.has(tu.id)) return byId.get(tu.id);
                skipLog(tu, state.rounds, 'chat.toolError.synthesisOnly');
                return { type: 'tool_result', tool_use_id: tu.id, is_error: true, content: JSON.stringify({ error: 'Nicht ausgeführt: die Recherche ist beendet. Antworte jetzt mit final_answer aus dem bisher Gesammelten.' }) };
              }),
              { type: 'text', text: instruction },
            ] });
          } else {
            // Pausierter Turn: nicht fortsetzen (das hiesse weitersuchen), sondern die
            // Anweisung erneut stellen. Ein tool_removal bleibt dabei die letzte Nachricht.
            messages = appendBeforeRemoval(messages, { role: 'user', content: [{ type: 'text', text: instruction }] }, removalMessage);
          }
          messages = fitToBudget(messages);
          result = await synthCall();
          others = (result.toolUses || []).filter(tu => tu.name !== 'final_answer');
        }
        if (result.stopReason === 'refusal') {
          finalText = refusalFinal(result);
          stopReason = 'refusal';
        } else {
          const finalUse = result.toolUses?.find(tu => tu.name === 'final_answer');
          // Kaputtes Argument-JSON im letzten möglichen Turn: keine Antwort, die man
          // speichern könnte — ehrlich als Fehler melden statt `{}` als leere Antwort.
          if (finalUse?.parseError) throw i18nError('job.error.agentFinalAnswerInvalid');
          if (finalUse) {
            await runFinalRoundTools(others, state.rounds);
            finalText = await consumeFinal(finalUse, state.rounds);
          } else if (others.some(tu => collectTools.has(tu.name))) {
            // Vorschläge ohne Antwort: ausführen (sammeln nur); parseFinal setzt den Hinweis.
            await runTools(others.filter(tu => collectTools.has(tu.name)), state.rounds);
          } else if (!others.length && result.stopReason !== 'pause_turn') {
            // Modell antwortete in Prosa statt via final_answer — Prosa IST die Antwort.
            ({ finalText } = await proseFinal(prose(result).text, state.rounds, { last: true }));
          }
          if (finalText == null) finalText = JSON.stringify({ antwort: '__i18n:chat.errors.maxIterReached__' });
        }
      }

      logger.info(`Abschluss: stop=${stopReason || '-'}, Runden=${state.rounds} (Provider-Stops ${providerStops.join(',') || '-'}), Werkzeug-Aufrufe=${toolLog.length}, übersprungen=${counters.skipped}, nicht angeboten=${counters.notOffered}, fehlgeschlagen=${counters.failed}.`);
      finalText = _ensureNonEmptyFinal(finalText);
      const rawAnswer = config.parseFinal(finalText, logger, ctx);
      // Die Belege zeigt das System als Liste unter der Antwort an. Steht in der
      // Antwort selbst ein Beleg-Absatz, ist das ein Echo des Verlaufs-Hinweises
      // (das Modell hat den Hinweis als eigenen Text gelesen und mitgeschrieben) —
      // er gehört nicht in die Antwort und wird hier entfernt
      // (lib/chat-history-note.js). Bleibt danach nichts übrig, ist die Antwort
      // leer: der Marker, nicht ein leerer Ballon.
      let antwort = stripHistoryNote(rawAnswer);
      if (rawAnswer && !antwort) antwort = EMPTY_ANSWER_MARKER;
      const answerCites = citedUrls; // die Nachfrage ist ein eigener Call
      const followup = makeProposalFollowup({
        collected: () => (config.collectedProposals ? config.collectedProposals(ctx) : ctx.proposals) || [],
        collectFromFinal: config.collectFromFinal ? ({ finalUse }) => config.collectFromFinal({ finalUse, ctx }) : null,
        collectTools, tools, runTools, call, logger, lastTurn: () => lastTurn, rounds: () => state.rounds,
        withinBudget: (msgs) => state.totalTokIn < inputTokenCap && estimate(msgs) <= tokenBudget,
        instructionFor: proposalFollowupInstruction,
        onStart: () => phaseStatus.set({ statusText: 'job.phase.agentProposals', progress: 94 }, { statusText: 'job.phase.agentProposals' }),
      });
      const missingProposal = await followup(antwort, stopReason);
      // Schweizer Buch ohne ß: Antwort und gesammelte Vorschläge auf ss, für alle vier
      // agentischen Chats an dieser einen Stelle (lib/swiss-spelling-book.js).
      const swiss = stopReason !== 'refusal' && await swissSpellingForBook(session.book_id, session.user_email || userEmail);
      if (swiss) antwort = swissChatOutput({ antwort }).antwort;

      const tpsVal = (state.genMs > 0 && state.totalTokOut > 0) ? state.totalTokOut / (state.genMs / 1000) : null;
      const model = state.lastModel || _defaultModelFor(provider);
      // Kosten und die Spalte web_searches (Basis des Kosten-Ledgers) nur mit den
      // bezahlten Server-Tool-Suchen; context_info zeigt alle.
      const answerUsd = costUsd({
        provider, model, ...usage(),
      });
      const web = allWeb();
      // Darf async sein (Buch-Chat: Volltext-Prüfung nur nach einem Deckel-Abbruch).
      const contextInfo = await config.buildContextInfo({
        toolLog, iter, rounds: state.rounds, webSearches: web.searches, webResults: web.results,
        webQueries: web.queries, citedUrls: answerCites, ctx, stopReason, costUsd: answerUsd, antwort, logger,
      });
      // Runden-Protokoll für alle agentischen Chats gleich (Werkzeug-Verlauf im UI).
      if (rounds.length) contextInfo.tool_rounds = rounds;
      if (missingProposal) contextInfo.missing_proposal = missingProposal;
      if (swiss) swissChatOutput({ proposals: contextInfo.proposals });
      const assistantMsgId = insertAssistantMessage(session.id, {
        content: antwort, contextInfo, vorschlaege: ctx.vorschlaege?.length ? ctx.vorschlaege : null, provider, model, tps: tpsVal, ...usage(),
      });
      persisted = true;

      const sessionTitle = await generateSessionTitle({ session, userMessage: turnText, assistantAnswer: antwort, provider, logger, signal: jobSignal });

      const base = {
        session_id: session.id,
        user_message_id: userMsgId,
        assistant_message_id: assistantMsgId,
        tokensIn: state.totalTokIn, tokensOut: state.totalTokOut,
        // Provider-Calls dieser Antwort (Werkzeug-Runden + Synthese).
        toolCalls: toolLog.length, iterations: state.rounds,
        // Vorschlaege der Runde (Nutzungs-Event job.finished, «Runden mit Vorschlag»).
        proposals: Array.isArray(contextInfo.proposals) ? contextInfo.proposals.length : 0,
        ...(sessionTitle ? { sessionTitle } : {}),
      };
      const payload = config.buildCompletePayload ? config.buildCompletePayload({ base, ctx }) : base;
      completeJob(jobId, payload, tpsVal, config.buildSummary({ session, sessionId, toolLog, iter, rounds: state.rounds, webSearches: web.searches, ctx }));
    } catch (e) {
      // Provider kann keine Werkzeuge: derselbe Job noch einmal auf dem Fallback-Pfad.
      // Sicher, weil AI_TOOLS_UNSUPPORTED nur aus callAIWithTools kommt und der
      // Rückfall nur vor der ersten beantworteten Runde greift — also vor jedem
      // Schreibpfad (Assistant-Nachricht, Ledger, Session-Titel).
      if (e?.code === 'AI_TOOLS_UNSUPPORTED' && config.fallbackJob && e.name !== 'AbortError' && fallbackAllowed) {
        logger.warn(`${config.errLabel}: Tool-Use nicht verfuegbar (${e.message}) – Rueckfall auf den klassischen Pfad.`);
        return config.fallbackJob(jobId, sessionId, userMsgId, message, userEmail);
      }
      // Bezahlte Runden eines gescheiterten/abgebrochenen Laufs: ohne Assistant-
      // Nachricht fehlte ihr Verbrauch sonst im Ledger (Budget-Gate, Admin-Usage).
      if (!persisted && session) {
        recordChatLedgerEntry({
          jobId, userEmail: session.user_email || userEmail, kind: session.kind, bookId: session.book_id,
          provider, model: state.lastModel || _defaultModelFor(provider),
          ...usage(),
        });
      }
      if (e.name !== 'AbortError') logger.error(`${config.errLabel}-Fehler: ${e.message}`, { stack: e.stack });
      if (!persisted) persistFailedRun({ userMsgId, runLog, err: e, cancelled: e?.name === 'AbortError', logger });
      failJob(jobId, e);
    }
  };
}

module.exports = { makeAgenticChatJob };
