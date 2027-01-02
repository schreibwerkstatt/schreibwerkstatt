'use strict';
// Seiten-Chat-Job (kind='page'): klassischer Chat neben dem Editor; Antwort-
// Envelope mit `vorschlaege` (zeichengenaue Textersetzung) + updatedAt-Staleness.

const { getSessionRow, setOpeningPageText, insertAssistantMessage } = require('../../../db/chat-sessions');
const { callAIChat, chatTemperature, getContextConfigFor, resolveProvider } = require('../../../lib/ai');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  getPrompts, getBookPrompts,
  readSections,
  getFiguren, getFigurenNamen, getLatestReview, getLatestPageCheck, getOpenIdeen, buildChatMessageHistory,
  bookTextOpts, bindJobTier, splitCurrentTurn, jobAbortSignal, settleAiUsage, settleFailedUsage, aiTruncatedError } = require('../shared');
const contentStore = require('../../../lib/content-store');
const { listWorldFacts } = require('../../../db/schema');
const { listFigureVoices } = require('../../../db/figures');
const { selectPageWorldFacts } = require('../../../lib/lektorat-weltfakten');
const { hasMsgThread } = require('../../../lib/html-text');
const { generateSessionTitle } = require('../chat-title');
const { recordChatLedgerEntry } = require('../../../db/cost-ledger');
const { runWithContext, getContext } = require('../../../lib/log-context');
const { _parseChatResponse, capVorschlaege, figurenBlockChars } = require('./shared');
const { applyChatEffort, EMPTY_ANSWER_MARKER } = require('../agentic-chat');
const { createThinkPhase } = require('../shared/think-phase');
const {
  pageChatBudget, pageChatKontextCaps, computePageChangeHunks, fitHistory, formatPromptSizes, historyReserve, shrinkKontextCaps,
} = require('./page-chat-context');
const { annotateVorschlagMatches, titelCollisions } = require('./page-chat-verify');
const { chapterFiguren, figurenNachtrag } = require('./page-chat-figuren');
const { loadPageChatKontext } = require('./page-chat-kontext');
const { loadStimmenBelege } = require('./page-chat-stimmen');
const { quoteUnifier } = require('./page-chat-quotes');
const { textOverlap } = require('../../../lib/esm-bridge');
const { loadPageRecherche, loadPageQuellen } = require('./page-chat-recherche');
const { buildHandlungsverlauf } = require('../../../lib/handlungsverlauf');
const { summaryMap } = require('../../../db/page-summaries');
const { preContextPassages, preContextStatus, retrievalQuery } = require('./book-chat-retrieval');
const embed = require('../../../lib/embed');
const appSettings = require('../../../lib/app-settings');
const { normalizeChatIdeeProposals, normalizeChatIdeeUpdates } = require('../../../lib/chat-idee-proposals');
const { pageQuoteHaystack } = require('../ideen-chat-tools');
const { quoteFoundIn } = require('../../../lib/quote-verify');
const { getPageStatus, statusChain } = require('../../../db/redaktion');
const { getBookSettings, getBookIdeenStages } = require('../../../db/book-settings');
const { isJournalisticBook } = require('../../../lib/buchtyp');
const { formatProposalNote, formatIdeenNote, formatBefundeNote, stripHistoryNote } = require('../../../lib/chat-history-note');
const { swissSpellingForBook, swissChatOutput, swissVorschlaege } = require('../../../lib/swiss-spelling-book');

// Zeichendeckel des Buch-Kontext-Blocks: der kleinere Wert aus dem Erst-Kontext-
// Deckel des Buch-Chats und 10 % des Seiten-Chat-Budgets — der Block ist Beiwerk,
// die Seite und der Verlauf haben Vorrang.
function _pageChatRagChars(budget) {
  const base = parseInt(appSettings.get('jobs.book_chat.pre_rag_chars'), 10) || 0;
  return Math.max(0, Math.min(base, Math.floor(budget.total * 0.1)));
}

// Buchweiter Kontext (non-fatal): die semantisch nächsten Stellen zur Frage aus
// ANDEREN Seiten (+ Szenen/Figuren/Orte/Fakten), aktuelle Seite ausgeschlossen —
// sie steht vollständig im Prompt. Ohne Embedding-Endpunkt oder mit top_k = 0 kein
// Block; bei Backend-Fehler `{ hits: [], error: true }` — der Block sagt dann, dass
// das übrige Buch nicht durchsucht wurde. Nur ein Abbruch wird weitergeworfen.
async function _pageChatBookContext(session, query, budget, signal, userEmail, logger) {
  const topK = parseInt(appSettings.get('jobs.page_chat.pre_rag_top_k'), 10);
  const chars = _pageChatRagChars(budget);
  if (!embed.isEnabled() || !(topK > 0) || chars < 500) return null;
  try {
    return await preContextPassages(session.book_id, query, {
      signal, userEmail, topK, chars, excludePageIds: [session.page_id],
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    logger.warn(`Buch-Kontext-Retrieval fehlgeschlagen (${e.message}) – Seiten-Chat ohne Buch-Kontext.`);
    return { hits: [], chars: 0, error: true };
  }
}

// Vorprüfung im POST-Handler (chat.js → _handleChatPost `preflight`), VOR dem
// Speichern der Frage: ist der Abschnitt schon für sich zu lang, scheitert jeder
// Job daran — die Frage bliebe unbeantwortet in der Session, und jeder neue
// Versuch legte eine weitere dazu. Dasselbe für eine überlange Frage (eingefügtes
// Kapitel): sie bliebe unbeantwortet stehen, und weil eine offene Frage eine Stunde
// lang an jede Folgefrage gehängt wird (shared/queries.js#splitCurrentTurn), schei-
// terte auch jede Folgefrage. Liefert null (weiter) oder die Fehlerantwort.
// Ladefehler sind kein Vorab-Befund: dann entscheidet der Job (pageChatLoadFailed).
// Der Job prüft den Deckel trotzdem selbst — die Seite kann bis zum Lauf wachsen.
async function pageChatPreflight(session, userEmail, message = '') {
  const { pageMax, messageMax } = pageChatBudget(_jobContextConfig(userEmail));
  const msgChars = String(message || '').trim().length;
  if (msgChars > messageMax) {
    return { status: 422, error_code: 'PAGE_CHAT_MESSAGE_TOO_LARGE', params: { chars: msgChars, max: messageMax } };
  }
  let sec;
  try {
    ({ sections: [sec] } = await readSections(session.book_id, { pageIds: [session.page_id], userEmail }));
  } catch { return null; }
  if (!sec) return null;
  const chars = sec.text.length;
  if (chars <= pageMax) return null;
  return { status: 422, error_code: 'PAGE_CHAT_PAGE_TOO_LARGE', params: { chars, max: pageMax } };
}

// Kontextfenster, mit dem der Job rechnen wird: Provider des Users und die
// Modellstufe des Jobs `chat` (wie runChatJob/Queue), nicht das globale Modell.
// In einem eigenen ALS-Kontext, damit der Stufen-Bag nicht am Request hängen bleibt.
function _jobContextConfig(userEmail) {
  const provider = resolveProvider({ userEmail });
  return runWithContext({ ...getContext(), aiJob: undefined }, () => {
    bindJobTier('chat', provider);
    return getContextConfigFor(provider);
  });
}

// Gliederung des Buchs (non-fatal): Abschnittstitel in Lesereihenfolge (Kontext
// für Titelfragen, Grundlage der Doppelungs-Markierung) und die Kapitel-Reihenfolge
// der Figuren-Nachträge (page-chat-figuren.js).
async function _loadOutline(bookId, logger) {
  try {
    const outline = await contentStore.bookOutline(bookId);
    const titles = outline.filter(n => n.type === 'page').map(n => ({
      id: n.id, name: n.name, chapter: contentStore.formatChapterPath(n.path),
    }));
    // Abschnitte mit Änderungsdatum: Stand der Welt-Fakten (lib/lektorat-weltfakten.js).
    const stand = new Map((await contentStore.listPages(bookId)).map(p => [p.id, p.updated_at]));
    const pages = titles.map(t => ({ id: t.id, name: t.name, updated_at: stand.get(t.id) || null }));
    return { outline, titles, pages };
  } catch (e) {
    logger.warn(`Gliederung nicht geladen (${e.message}) – Seiten-Chat ohne Titelliste.`);
    return { outline: [], titles: [], pages: [] };
  }
}

// Ideen übergeordneter Kapitel tragen den Kapitelnamen (Prompt: «[Oberkapitel «…»]»);
// Namen aus der Gliederung, nicht per SQL-JOIN.
function _withChapterNames(ideen, pageNode) {
  if (!pageNode) return ideen;
  const names = new Map((pageNode.chapter_ids || []).map((id, i) => [id, pageNode.path?.[i] || '']));
  return ideen.map(i => (i.ancestor ? { ...i, chapter_name: names.get(i.chapter_id) || null } : i));
}

async function runChatJob(jobId, sessionId, userMsgId, message, userEmail) {
  const logger = makeJobLogger(jobId);
  const {
    buildChatSystemPrompt, SCHEMA_CHAT, historyTrimNote, formatPageChange,
    buildPageChatBookContext, normalizeTitle, pageChatFigurenNachtrag, buildPendingTurn,
  } = await getPrompts(userEmail);
  const effectiveProvider = resolveProvider({ userEmail });
  // Modellstufe vor dem Fenster: getContextConfigFor liest Fenster und Output-Cap
  // des Bag-Modells (shared/model-tier.js, idempotent zur Bindung in der Queue).
  bindJobTier('chat', effectiveProvider, logger);
  const aiCfg = getContextConfigFor(effectiveProvider);
  // Denk-Tiefe (nur Claude): ohne Setting gälte der Modell-Default, und ein
  // Modellwechsel änderte still Dauer und Kosten jeder Antwort.
  const effort = applyChatEffort(effectiveProvider, 'ai.claude.effort.pagechat');
  if (effort) logger.info(`Effort: ${effort}.`);
  // Verbrauch des KI-Calls, falls der Lauf danach ohne gespeicherte Antwort endet
  // (Truncation, Fehler vor dem Insert): landet dann über recordChatLedgerEntry im
  // Ledger statt nirgends — wie im Buch-Chat.
  let session = null;
  let spent = null;
  try {
    updateJob(jobId, { statusText: 'job.phase.preparing', progress: 5 });

    session = getSessionRow(sessionId, userEmail);
    // kind 'page': zweite Schicht hinter dem POST-Handler — eine Session anderer
    // Art läuft hier nie, auch nicht über einen direkten Job-Aufruf.
    if (!session || session.kind !== 'page') throw i18nError('job.error.sessionNotFound');

    // Seiteninhalt frisch laden (via content-store). Name und Kapitel kommen aus
    // derselben Zeile — das Kapitel filtert unten die Figuren. Ohne Seite gibt es
    // keinen Seiten-Chat: ein Fehlschlag endet als Job-Fehler, nicht als Antwort
    // „über" eine leere Seite (deren Vorschläge auf nichts zeigen könnten).
    if (!(session.page_id > 0)) throw i18nError('job.error.pageChatLoadFailed');
    let sec;
    try {
      ({ sections: [sec] } = await readSections(session.book_id, {
        pageIds: [session.page_id], userEmail, keepHtml: true, withCompare: true,
      }));
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      logger.warn(`Seiteninhalt konnte nicht geladen werden: ${e.message}`);
      throw i18nError('job.error.pageChatLoadFailed');
    }
    if (!sec) {
      logger.warn(`Seiteninhalt konnte nicht geladen werden: page=${session.page_id} nicht im Buch ${session.book_id}`);
      throw i18nError('job.error.pageChatLoadFailed');
    }
    const pd = { html: sec.html, name: sec.title, updated_at: sec.updatedAt, chapter_id: sec.chapterId };
    // Zwei Sichten derselben Seite aus dem Abschnitts-Leser: `pageText` (kompakt,
    // einzeilig) ist die Vergleichsform — Diff gegen den Stand beim Chat-Start
    // (`opening_page_text`, gleiche Normalform) und Fundstellen-Prüfung der
    // Vorschläge. `promptText` behält Absatzgrenzen: das Modell sieht Absätze und
    // Dialogwechsel und schlägt keine `original` über eine Absatzgrenze vor (die der
    // Apply-Guard ohnehin abwiese). Der Matcher kollabiert Whitespace, `\n\n` in
    // einem `original` ist darum unschädlich.
    const textOpts = bookTextOpts(session.book_id, userEmail);
    const pageText = sec.compare;
    // Anführungszeichen im Stil des Buchs, wie sie nach dem Übernehmen dastehen.
    const unifyQuotes = await quoteUnifier(sec.text, getBookSettings(session.book_id, userEmail) || {});
    const promptText = unifyQuotes(sec.text);
    const pageUpdatedAt = pd.updated_at || null;
    const pageChapterId = pd.chapter_id ?? null;
    session.page_name = pd.name || null;

    // Budget (routes/jobs/chat/page-chat-context.js): Seitentext gedeckelt, Stand
    // beim Chat-Start nur als Diff, Verlauf auf den Rest gekürzt.
    const budget = pageChatBudget(aiCfg);
    if (promptText.length > budget.pageMax) {
      throw i18nError('job.error.pageChatPageTooLarge', { chars: promptText.length, max: budget.pageMax });
    }
    logger.info(`Start: «${session.page_name || '-'}» session=${sessionId}, page=${session.page_id || '-'}, msg-len=${message.length}`);

    // Figuren des Kapitels; hat die Analyse dem Kapitel keine zugeordnet, die des
    // ganzen Buchs (page-chat-figuren.js — sonst hält das Modell eine bekannte
    // Figur für neu). Kapitel-stabil → Block 1.
    const { figuren, scope: figurenScope } = chapterFiguren(
      (chId) => getFiguren(session.book_id, userEmail, chId), pageChapterId);
    const review  = getLatestReview(session.book_id, userEmail);
    const lektorat = getLatestPageCheck(session.page_id, userEmail);
    const { outline, titles: bookTitles, pages: bookPages } = await _loadOutline(session.book_id, logger);
    // Welt-Fakten + Sprechweise zu diesem Abschnitt (gleiche Auswahl wie das Lektorat).
    const figurenVoices = listFigureVoices(session.book_id, userEmail);
    const { welt: weltfakten, soziolekte } = selectPageWorldFacts({
      facts: listWorldFacts(session.book_id, userEmail, { withChapterIds: true, withManual: true }),
      figuren: figurenVoices,
      chapterId: pageChapterId, text: pageText, pageName: pd.name, pageId: session.page_id, pages: bookPages,
    });
    const { SYSTEM_CHAT: chatSysPrompt } = await getBookPrompts(session.book_id, userEmail);
    // Offene Ideen des Abschnitts und aller Kapitel seines Pfads (Pendenzen am
    // Oberkapitel gelten für jeden Abschnitt darunter). Ohne Gliederung nur das
    // direkte Kapitel.
    const pageNode = outline.find(n => n.type === 'page' && n.id === session.page_id) || null;
    const ideen = _withChapterNames(
      getOpenIdeen(session.page_id, userEmail, pageNode ? { chapterIds: pageNode.chapter_ids || [] } : {}),
      pageNode);
    const ideenStages = ideen.length ? getBookIdeenStages(session.book_id) : [];

    const { wordTriples, isWorkedIn } = textOverlap();
    const pageTriples = wordTriples(pageText);
    const workedIn = (v) => isWorkedIn(pageTriples, v?.original, v?.ersatz);
    const annotate = (r) => {
      if (r.role !== 'assistant') return '';
      const parts = [];
      if (r.vorschlaege) {
        try { parts.push(formatProposalNote(JSON.parse(r.vorschlaege), { workedIn })); } catch { /* kaputtes JSON: ohne Anhang */ }
      }
      if (r.context_info) {
        try {
          const ci = JSON.parse(r.context_info);
          parts.push(formatBefundeNote(ci.logik_befunde), formatIdeenNote(ci.proposals));
        } catch { /* dito */ }
      }
      return parts.filter(Boolean).join('\n\n');
    };
    // Fragen ohne Antwort der letzten Stunde (Lauf abgebrochen/gescheitert) werden
    // gekennzeichnet Teil des aktuellen Turns (`turn`), damit ein Nachtrag wie «ich
    // meinte …» seinen Bezug behält; wortgleich neu getippt steht eine nur einmal drin
    // (splitCurrentTurn). `turnText` = dieselben ohne Kennzeichnung (Figuren, Suche, Titel).
    // sanitize: ein Echo des Verlaufs-Anhangs in einer gespeicherten Antwort wird
    // entfernt, BEVOR der Anhang angehängt wird — sonst wiederholt das Modell das
    // Muster (lib/chat-history-note.js).
    const { history: fullHistory, turn, text: turnText } = splitCurrentTurn(buildChatMessageHistory(session.id, {
      annotate,
      sanitize: (r) => (r.role === 'assistant' ? stripHistoryNote(r.content) : r.content),
    }), message, { sessionId: session.id, formatTurn: buildPendingTurn });

    // Figuren, die Abschnitt oder Frage beim Namen nennen und die Block 1 nicht trägt:
    // Stammzeile in Block 2 (Abschnitt) bzw. in der Präambel der Frage.
    const namen = getFigurenNamen(session.book_id, userEmail);
    const nachtrag = figurenNachtrag({
      namen,
      blockFiguren: figuren, outline, pageText: promptText, question: turnText,
    });
    // Zeitstrahl, Kontinuitäts-Befunde des Kapitels, offene Ideen im übrigen Buch
    // (page-chat-kontext.js). Non-fatal: fehlt etwas, läuft der Chat ohne den Block.
    let kontext = { zeitstrahl: [], kontinuitaet: [], buchIdeen: [], szenen: [], innenleben: [] };
    try {
      kontext = loadPageChatKontext({
        bookId: session.book_id, userEmail, outline, pageId: session.page_id, chapterId: pageChapterId, ideen,
        pageText: promptText, namen,
      });
    } catch (e) {
      logger.warn(`Zusatzkontext nicht geladen (${e.message}) – Seiten-Chat ohne Zeitstrahl/Kontinuität/Buch-Ideen/Szenen.`);
    }
    // Recherche-Einträge und Quellen, die eindeutig an diesem Abschnitt hängen
    // (page-chat-recherche.js). Non-fatal wie der übrige Zusatzkontext.
    let recherche = [];
    let quellen = [];
    try {
      recherche = loadPageRecherche(session.book_id, session.page_id);
      quellen = loadPageQuellen(session.book_id, session.page_id);
    } catch (e) {
      logger.warn(`Recherche/Quellen nicht geladen (${e.message}) – Seiten-Chat ohne diese Blöcke.`);
    }
    if (recherche.length || quellen.length) {
      logger.info(`Abschnitts-Material: ${recherche.length} Recherche-Einträge (${recherche.filter(r => r.befunde.length).length} mit Befund), ${quellen.length} Quellen.`);
    }
    // Wie diese Figuren im Buch wirklich sprechen (page-chat-stimmen.js). Non-fatal.
    let stimmen = null;
    try {
      stimmen = await loadStimmenBelege({
        bookId: session.book_id, userEmail, pageId: session.page_id, soziolekte, figuren: figurenVoices, outline,
        signal: jobAbortSignal(jobId),
      });
      if (stimmen.figuren.length) logger.info(`Stimmen: ${stimmen.figuren.map(f => `${f.woerter.length} Wörter/${f.saetze.length} Sätze`).join(', ')}.`);
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      logger.warn(`Stimmen aus dem Buch nicht geladen (${e.message}) – Seiten-Chat nur mit der erfassten Sprechweise.`);
    }
    // Inhaltsangaben je Abschnitt in Lesereihenfolge — der Prompt nimmt daraus die
    // Nachbarn des aktuellen Abschnitts (prompts/handlungsverlauf.js). Non-fatal.
    let handlungsverlauf = null;
    try {
      handlungsverlauf = buildHandlungsverlauf(outline, summaryMap(session.book_id));
    } catch (e) {
      logger.warn(`Inhaltsangaben nicht geladen (${e.message}) – Seiten-Chat ohne Nachbar-Umfeld.`);
    }
    if (figurenScope !== 'kapitel' || nachtrag.abschnitt.length || nachtrag.frage.length) {
      logger.info(`Figuren: ${figurenScope} (${figuren.length}), Nachtrag Abschnitt ${nachtrag.abschnitt.length}, Frage ${nachtrag.frage.length}.`);
    }


    // opening_page_text: der Stand, den das Modell in der ersten Runde sah. Hat
    // der Autor seither editiert, geht nur ein kompakter Wort-Diff an die KI —
    // nie eine zweite Vollfassung neben dem aktuellen Stand. In der ersten Runde
    // gibt es keine frühere Antwort, auf die sich ein Diff beziehen könnte
    // (Edits zwischen Öffnen der Karte und erster Frage sind für das Modell
    // schlicht der Text): dort kein Diff, sondern den Ausgangsstand setzen.
    let pageChangeNote = null;
    if (fullHistory.length === 0) {
      setOpeningPageText(session.id, pageText);
    } else {
      const pageChange = computePageChangeHunks(unifyQuotes(session.opening_page_text), unifyQuotes(pageText), { maxChars: budget.changeNoteMax });
      pageChangeNote = pageChange ? formatPageChange(pageChange) : null;
    }
    // Bearbeitungsstand des Abschnitts (docs/bearbeitungsstand.md): steuert die
    // Art des Feedbacks (Rohfassung → Aufbau, final → Feinschliff).
    const stand = getPageStatus(session.page_id);
    const chain = stand ? statusChain(isJournalisticBook(getBookSettings(session.book_id, userEmail))) : [];
    const editStatus = stand && chain.includes(stand.status) ? { status: stand.status, stale: stand.stale, chain } : null;
    // Buch-Kontext: pro Frage andere Bytes → NICHT im System-Prompt (er bräche den
    // Präfix hinter Block 2, der ganze Verlauf würde jede Runde neu bezahlt), sondern
    // als Präambel vor der Frage in deren User-Nachricht — wie der Erst-Kontext des
    // agentischen Buch-Chats. Persistiert wird nur die Frage. Suchtext = Frage +
    // letzte Runde (Folgefragen).
    const signal = jobAbortSignal(jobId);
    const bookCtx = await _pageChatBookContext(session, retrievalQuery(turnText, fullHistory), budget, signal, userEmail, logger);
    const bookCtxText = bookCtx ? buildPageChatBookContext(bookCtx.hits, preContextStatus(bookCtx)) : '';
    // Figuren aus der Frage: hängen an der Frage, nicht am Kapitel → Präambel wie der
    // Buch-Kontext (im System-Prompt bräche jede Frage den Cache-Präfix).
    const frageFigText = pageChatFigurenNachtrag(nachtrag.frage, 'frage').join('\n').trim();
    const preamble = [frageFigText, bookCtxText].filter(Boolean).join('\n\n');
    const userContent = preamble ? `${preamble}\n\n=== FRAGE ===\n${turn}` : turn;
    if (bookCtxText) logger.info(`Buch-Kontext: ${bookCtx.hits.length} Stellen, ${bookCtx.chars} Zeichen.`);

    // System-Prompt. Der Verlauf hat einen Mindestplatz (historyReserve): passt der
    // Prompt daneben nicht, schrumpfen Figuren, Zeitstrahl, Kontinuität, Buch-Ideen,
    // Szenen, Nachbarn, Recherche, Quellen und Lektorat anteilig und er wird neu gebaut
    // (page-chat-context.js#shrinkKontextCaps) — statt dass der Verlauf leer ausgeht
    // oder der Job am Budget scheitert. Bei Claude greift das praktisch nie.
    // Figuren-Block: Form über Setting jobs.page_chat.figuren_modus (prompts/chat.js).
    const figurenModus = appSettings.get('jobs.page_chat.figuren_modus') || 'ohne_listen';
    const available = budget.total - userContent.length - historyReserve(fullHistory, budget.total);
    let kontextMaxChars = pageChatKontextCaps(aiCfg);
    // Figuren: kapitel-gefiltert, aber Volldossiers → gleicher Deckel wie im Buch-Chat.
    let figurenMaxChars = figurenBlockChars(aiCfg);
    let promptSizes;
    let systemPrompt;
    let sysChars;
    for (let round = 0; ; round++) {
      promptSizes = {};
      systemPrompt = buildChatSystemPrompt(session.page_name || '–', promptText, figuren, review,
        chatSysPrompt, pageChangeNote, ideen, lektorat, { figurenMaxChars, editStatus, hatNachrichten: hasMsgThread(pd.html), langCode: textOpts.langCode,
          bookTitles, currentPageId: session.page_id, weltfakten, soziolekte, stimmen, ideenStages, sizes: promptSizes,
          figurenModus, figurenScope, abschnittFiguren: nachtrag.abschnitt,
          zeitstrahl: kontext.zeitstrahl, kontinuitaet: kontext.kontinuitaet, buchIdeen: kontext.buchIdeen, szenen: kontext.szenen, innenleben: kontext.innenleben,
          handlungsverlauf, recherche, quellen, kontextMaxChars });
      sysChars = systemPrompt.reduce((n, b) => n + (b.text || '').length, 0);
      const shrunk = round < 3 ? shrinkKontextCaps(promptSizes, sysChars, available) : null;
      if (!shrunk) {
        if (round > 0) logger.info(`Zusatzkontext gekürzt (${round}×): System ${sysChars} Zeichen, Platz ${available}.`);
        break;
      }
      // buildFigurenBlock liest 0 als «Default» — mindestens 1 Zeichen.
      figurenMaxChars = Math.max(1, Math.min(figurenMaxChars, shrunk.figuren));
      kontextMaxChars = Object.fromEntries(Object.entries(kontextMaxChars)
        .map(([k, v]) => [k, Math.min(v, shrunk[k] ?? v)]));
    }

    // Konversationshistorie: frühere Vorschläge samt Status als Anhang der
    // jeweiligen Antwort, dann auf das Restbudget gekürzt (älteste zuerst).
    const historyBudget = budget.total - sysChars - userContent.length;
    if (historyBudget < 0) {
      throw i18nError('job.error.pageChatContextFull', { chars: sysChars + userContent.length, max: budget.total });
    }
    const { messages: history, dropped } = fitHistory(fullHistory, historyBudget);
    logger.info(formatPromptSizes(promptSizes, {
      buchKontext: bookCtxText.length,
      figurenFrage: frageFigText.length,
      verlauf: history.reduce((n, m) => n + String(m.content || '').length, 0),
      verlaufNachrichten: history.length,
    }));
    // Cache: Breakpoint auf das Ende des Verlaufs (vor der aktuellen Frage), damit der
    // NÄCHSTE Turn System + Verlauf liest, obwohl seine Frage samt Präambel neu ist;
    // zusätzlich der Breakpoint auf der letzten Nachricht (cacheLastMessage). Die
    // Markierung ist kein API-Feld — lib/ai/claude.js entfernt sie; andere Provider
    // bekommen sie gar nicht erst.
    const markHistoryEnd = preamble && effectiveProvider === 'claude' && history.length > 0;
    const aiMessages = [
      ...(markHistoryEnd ? [...history.slice(0, -1), { ...history.at(-1), cacheBreakpoint: true }] : history),
      { role: 'user', content: userContent },
    ];
    if (dropped > 0) {
      aiMessages[0] = { ...aiMessages[0], content: `${historyTrimNote(dropped)}\n\n${aiMessages[0].content}` };
      logger.info(`Verlauf gekürzt: ${dropped} ältere Nachricht(en) weggelassen (Budget ${historyBudget} Zeichen).`);
    }

    updateJob(jobId, { statusText: 'job.phase.aiReply', progress: 10 });

    // Fortschritt 10…97 %: Denkphase zeitbasiert (think-phase.js), danach der
    // gestreamte Text gegen eine grobe Erwartung (eine Antwort mit Vorschlägen
    // hat selten mehr als ~4000 Zeichen). Ohne das stand der Balken während des
    // stummen Denkens (oft über eine Minute) bei 10 % still.
    const EXPECTED_ANSWER_CHARS = 4000;
    let lastChars = 0;
    const progressAt = (chars) => Math.min(97, 10 + Math.round(87 * think.fraction(chars / EXPECTED_ANSWER_CHARS)));
    const think = createThinkPhase({ onTick: () => updateJob(jobId, { progress: progressAt(lastChars) }) });
    const onProgress = ({ chars, tokIn, thinking }) => {
      if (thinking && think.set(true)) updateJob(jobId, { statusText: 'job.phase.aiThinking' });
      else if (think.active && chars > 0 && think.set(false)) updateJob(jobId, { statusText: 'job.phase.aiReply' });
      lastChars = chars;
      const updates = { progress: progressAt(chars) };
      if (tokIn > 0)  updates.tokensIn  = tokIn;
      if (chars > 0)  updates.tokensOut = Math.floor(chars / aiCfg.charsPerToken);
      updateJob(jobId, updates);
    };

    // cacheLastMessage: Verlaufsende + letzte Nachricht mit 5-min-TTL wie Block 2 —
    // der Verlauf hängt hinter dem Abschnitt und bricht mit ihm (prompts/chat.js,
    // Kommentar über buildChatSystemPrompt). Der Buch-Kontext steht in der Frage.
    let aiRes;
    try {
      aiRes = await callAIChat(aiMessages, systemPrompt, onProgress, null, signal, undefined, SCHEMA_CHAT, chatTemperature(), true);
    } finally {
      think.set(false);
    }
    const { text, truncated, tokensIn, tokensOut, provider, genDurationMs } = aiRes;
    // Status-Anzeige und gespeicherte Nachricht zeigen dieselben Tokens.
    spent = settleAiUsage(jobId, aiRes);
    if (truncated) throw aiTruncatedError(aiCfg.maxTokensOut, tokensIn, tokensOut);

    const parsed = _parseChatResponse(text, aiRes, logger);
    // Schweizer Buch ohne ß: Antwort, Ersatztexte, Titel und Ideen-Vorschläge auf ss
    // (lib/swiss-spelling-book.js) — die Modelle schreiben ß trotz Sprachnorm im Prompt.
    const swiss = await swissSpellingForBook(session.book_id, userEmail);
    if (swiss) {
      parsed.antwort = swissChatOutput({ antwort: parsed.antwort }).antwort;
      parsed.vorschlaege = swissVorschlaege(parsed.vorschlaege);
      parsed.titel_varianten = swissChatOutput({ proposals: parsed.titel_varianten }).proposals;
      parsed.ideen = swissChatOutput({ proposals: parsed.ideen }).proposals;
      parsed.ideen_aenderungen = swissChatOutput({ proposals: parsed.ideen_aenderungen }).proposals;
    }
    const { titel_varianten: titelVarianten, ideen: rawIdeen, ideen_aenderungen: rawIdeenAenderungen = [], fallback, lostVorschlaege } = parsed;
    // Echo des Verlaufs-Anhangs entfernen: die Vorschläge und Ideen stehen in der
    // Liste unter der Antwort, nicht in ihr (lib/chat-history-note.js). Bleibt
    // danach nichts übrig, ist die Antwort leer: der Marker, kein leerer Ballon.
    const stripped = stripHistoryNote(parsed.antwort);
    const antwort = (parsed.antwort && !stripped) ? EMPTY_ANSWER_MARKER : stripped;
    const { vorschlaege, dropped: vorschlaegeGekappt } = capVorschlaege(parsed.vorschlaege);
    if (vorschlaegeGekappt) logger.info(`${vorschlaegeGekappt} Vorschläge über dem Deckel verworfen.`);
    // Ideen-Vorschläge: Anker = dieser Abschnitt (eine page_id des Modells darf
    // auf einen anderen Abschnitt desselben Buchs zeigen). Nichts wird angelegt —
    // der User erfasst jeden einzeln (POST /ideen).
    const ideenCreates = normalizeChatIdeeProposals(rawIdeen, { bookId: session.book_id, defaultPageId: session.page_id });
    // Änderungen an den offenen Ideen im Prompt: «erledigt» nur mit einem Beleg,
    // der im Abschnitt steht — Heuhaufen = derselbe Text, gegen den die Übernahme
    // erneut prüft (ideen-chat-tools.js#pageQuoteHaystack / belegInPage).
    const haystack = rawIdeenAenderungen.length ? pageQuoteHaystack(pd.html) : '';
    const { proposals: ideenUpdates, dropped: updatesDropped } = normalizeChatIdeeUpdates(rawIdeenAenderungen, {
      ideen, stages: ideenStages, pageId: session.page_id, pageName: pd.name || null, chapterId: pageChapterId,
      belegOk: (t) => quoteFoundIn(t, haystack, { strict: true }),
    });
    if (updatesDropped) logger.info(`${updatesDropped} Ideen-Änderung(en) verworfen (unbekannte Idee, keine Änderung oder «erledigt» ohne gefundenen Beleg).`);
    const ideenProposals = [...ideenCreates, ...ideenUpdates];
    // Fundstellen-Prüfung gegen den Text, den das Modell gesehen hat: „Stelle nie
    // gefunden" ist eine andere Aussage als „inzwischen veraltet" (UI).
    await annotateVorschlagMatches(vorschlaege, pageText);
    // Titelvarianten, die einem ANDEREN Abschnittstitel des Buchs gleichen: die
    // Karte markiert sie («gibt es schon»), statt sie wortlos anzubieten.
    const titelDoppelt = titelCollisions(titelVarianten, bookTitles, session.page_id, normalizeTitle);
    const unmatched = vorschlaege.filter(v => v.match).length;
    if (unmatched) logger.info(`${unmatched} von ${vorschlaege.length} Vorschlägen ohne eindeutige Fundstelle.`);
    if (fallback) {
      logger.warn(`Chat-Antwort kein valides JSON – Rohtext (gesäubert) wird gespeichert${lostVorschlaege ? ', Vorschläge verloren' : ''}.`);
    }
    // Seiten-Chat-Metadaten im vorhandenen `context_info`-JSON (keine eigene
    // Spalte): Parse-Fallback + verlorene Vorschläge (UI-Hinweis), Titelvarianten,
    // gekürzter Verlauf.
    const contextInfo = {
      ...(fallback ? { parse_fallback: true } : {}),
      ...(lostVorschlaege ? { lost_vorschlaege: true } : {}),
      ...(titelVarianten.length ? { titel_varianten: titelVarianten } : {}),
      ...(titelDoppelt.length ? { titel_doppelt: titelDoppelt } : {}),
      ...(ideenProposals.length ? { proposals: ideenProposals } : {}),
      ...(dropped > 0 ? { history_trimmed: dropped } : {}),
      ...(vorschlaegeGekappt > 0 ? { vorschlaege_gekappt: vorschlaegeGekappt } : {}),
      ...(bookCtxText ? { book_context: { count: bookCtx.hits.length, chars: bookCtx.chars } } : {}),
      // Kapitel ohne Figuren-Zuordnung (Analyse älter als das Kapitel): die Karte
      // zeigt unter der Antwort einen Hinweis auf die Komplettanalyse.
      ...(figurenScope === 'fallback' ? { figuren_fallback: true } : {}),
    };

    const chatTps = (genDurationMs != null && tokensOut > 0) ? tokensOut / (genDurationMs / 1000) : null;
    const assistantMsgId = insertAssistantMessage(session.id, {
      ...spent, content: antwort, tps: chatTps,
      vorschlaege: vorschlaege.length > 0 ? vorschlaege : null,
      contextInfo: Object.keys(contextInfo).length > 0 ? contextInfo : null,
    });
    spent = null;
    completeJob(jobId, {
      session_id: session.id,
      user_message_id: userMsgId,
      assistant_message_id: assistantMsgId,
      updatedAt: pageUpdatedAt,
      tokensIn, tokensOut,
      proposals: vorschlaege.length + ideenProposals.length,
      // Titel folgt asynchron (unten); das Frontend holt ihn mit der Historie nach.
      titlePending: !session.title,
    }, chatTps, `«${session.page_name || '-'}» session=${sessionId}, ${vorschlaege.length} Vorschläge, ${ideenCreates.length} Ideen, ${ideenUpdates.length} Ideen-Änderungen`);
    // Titel NACH completeJob: ein zweiter KI-Call vor dem Job-Ende hielt die
    // fertige Antwort um seine ganze Laufzeit zurück. Non-fatal, persistiert selbst.
    void generateSessionTitle({ session, userMessage: turnText, assistantAnswer: antwort, provider, logger });
  } catch (e) {
    spent ||= settleFailedUsage(jobId, e);
    if (spent && session) {
      recordChatLedgerEntry({
        jobId, userEmail, kind: 'page', bookId: session.book_id, ...spent,
        provider: spent.provider || effectiveProvider,
      });
    }
    if (e.name !== 'AbortError') logger.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

module.exports = { runChatJob, pageChatPreflight, _jobContextConfig };
