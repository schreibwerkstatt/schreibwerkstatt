'use strict';
// Buch-Chat-Job (kind='book', buchweit, read-only): klassischer Pfad (Seiten
// vorab laden + Relevanz-Scoring) UND agentischer Pfad (Tool-Use über den
// Buchindex). Dispatcher wählt anhand der App-Settings (Provider/Modus).

const { db } = require('../../../db/schema');
const { callAIChat, chatTemperature, getContextConfigFor, resolveProvider, providerSupportsTools } = require('../../../lib/ai');
const { buildAgenticHistory } = require('../agentic-chat');
const {
  _promptConfig,
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  getPrompts, getBookPrompts,
  htmlToText, jobAbortControllers,
  getFiguren, getLatestReview,
  bindJobTier, readSections, splitCurrentTurn,
} = require('../shared');
const { swissSpellingForBook, swissChatOutput } = require('../../../lib/swiss-spelling-book');
const contentStore = require('../../../lib/content-store');
const { generateSessionTitle } = require('../chat-title');
const embed = require('../../../lib/embed');
const { selectPassagesSemantic, retrievalQuery } = require('./book-chat-retrieval');
const { centeredSnippet } = require('../../../lib/snippet-window');
const { bindJobOverride } = require('../../../lib/ai/config');
const appSettings = require('../../../lib/app-settings');
const { recordChatLedgerForMessage, recordChatLedgerEntry } = require('../../../db/cost-ledger');
const { getSessionWithBookName } = require('../../../db/chat-sessions');
const { listPagesWithStats } = require('../../../db/book-chat/catalog');
const { summaryMap } = require('../../../db/page-summaries');
const {
  _parseChatResponse, figurenBlockChars,
  bookPageCache, BOOK_PAGE_CACHE_TTL_MS, bookPageCacheGeneration, storeBookPageCache,
} = require('./shared');
const { escapeRegex } = require('../../../lib/regex-escape.js');

// Fallback-Stoppwörter für Book-Chat (Default-Locale); wird pro Job locale-spezifisch überschrieben
const _BOOK_CHAT_STOPWORDS = new Set(
  (() => {
    const def = _promptConfig.defaultLocale || 'de-CH';
    return (_promptConfig.locales?.[def]?.stopwords) || _promptConfig.stopwords || [];
  })()
);

// Suchwörter der Anfrage: an Unicode-Wortgrenzen getrennt — deutsche Anführungs-
// zeichen („…“, ‚…‘), Apostroph ’, Binde- und Gedankenstrich trennen wie Leerraum —,
// ohne Stoppwörter, ab 3 Zeichen, ohne Dubletten.
function _queryTokens(query, stopwords) {
  return [...new Set(String(query || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter(w => w.length >= 3 && !stopwords.has(w)))];
}

// Stichwort-Scorer einer Anfrage: die Suchmuster entstehen einmal, je Abschnitt wird
// nur gezählt (höchstens 5 Treffer pro Suchwort, damit ein Füllwort nicht dominiert).
// Ein Suchwort zählt am Wortanfang (Unicode-Grenze davor): «Anna» trifft «Annas»,
// «art» aber nicht «Wartezimmer». Ohne Stoppwort-Liste der Buch-Locale gilt die
// der Default-Locale — eine leere Liste liesse «und», «der», «die» mitzählen.
function _makeKeywordScorer(query, stopwords = _BOOK_CHAT_STOPWORDS) {
  const stop = stopwords && stopwords.size ? stopwords : _BOOK_CHAT_STOPWORDS;
  const patterns = _queryTokens(query, stop)
    .map(tok => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(tok)}`, 'gu'));
  return (text) => {
    if (!patterns.length) return 0;
    const low = String(text || '').toLowerCase();
    let score = 0;
    for (const re of patterns) score += Math.min((low.match(re) || []).length, 5);
    return score;
  };
}

// Mindestanteil eines Abschnitts im Querschnitt (kein Stichwort trifft): darunter
// trägt ein Ausschnitt keine Aussage. Reicht das Budget nicht für alle Abschnitte,
// kommt jeder k-te — über das ganze Buch verteilt statt gar keiner.
const SPREAD_MIN_CHARS = 500;
// Rest-Budget, unter dem kein weiterer Abschnitt mehr angefangen wird.
const MIN_PAGE_SLICE_CHARS = 100;

function _spreadPages(pages, budget) {
  const nonEmpty = pages.filter(p => p.text);
  if (!nonEmpty.length || budget <= 0) return [];
  const count = Math.max(1, Math.min(nonEmpty.length, Math.floor(budget / SPREAD_MIN_CHARS)));
  const step = nonEmpty.length / count;
  const picked = Array.from({ length: count }, (_, i) => nonEmpty[Math.floor(i * step)]);
  // Gleicher Anteil je Abschnitt; kurze Abschnitte gehen ganz rein und geben ihren
  // Rest an die längeren ab.
  const share = new Map();
  let rest = budget;
  let left = picked.length;
  for (const p of [...picked].sort((a, b) => a.text.length - b.text.length)) {
    const n = Math.min(p.text.length, Math.floor(rest / left));
    share.set(p, n);
    rest -= n;
    left--;
  }
  return picked.map(p => ({ ...p, text: p.text.slice(0, share.get(p)) })).filter(p => p.text);
}

/**
 * Abschnittsauswahl des Stichwort-Pfads. Mit Treffern: nur Abschnitte mit Treffer,
 * nach Relevanz, bis das Budget voll ist; ein Abschnitt, der nicht mehr ganz passt,
 * kommt als Ausschnitt um die Stelle mit den meisten Anfrage-Wörtern
 * (centeredSnippet) — nicht ab seinem Anfang, sonst fehlte bei grossen Abschnitten
 * gerade die Fundstelle. Abschnitte ohne Treffer füllen kein Restbudget auf: sie
 * stünden gleichrangig neben den Fundstellen im Prompt. Ohne jeden Treffer: ein
 * Querschnitt durchs Buch (_spreadPages).
 * `pages` = [{ name, id, slug, book_slug, text }] in Lesereihenfolge.
 * @returns {{ selectedPages: object[], usedChars: number }}
 */
function _selectKeywordPages(pages, { query, budget, score }) {
  const scored = pages.map(p => ({ p, score: score(p.text) }));
  if (!scored.some(s => s.score > 0)) {
    const selectedPages = _spreadPages(pages, budget);
    return { selectedPages, usedChars: selectedPages.reduce((n, p) => n + p.text.length, 0) };
  }
  scored.sort((a, b) => b.score - a.score);
  const selectedPages = [];
  let usedChars = 0;
  for (const { p, score: s } of scored) {
    if (s <= 0) break;
    const remaining = budget - usedChars;
    if (remaining < MIN_PAGE_SLICE_CHARS) break;
    const text = p.text.length <= remaining ? p.text : centeredSnippet(p.text, query, remaining).snippet.slice(0, remaining);
    if (!text) continue;
    selectedPages.push({ ...p, text });
    usedChars += text.length;
  }
  return { selectedPages, usedChars };
}

// Per-Job-Override für den Buch-Chat (klassisch + agentisch). Modell, Fenster,
// Output-Cap, Timeout (openai-compat auch Thinking) kommen aus der Stufe des Jobs
// `book-chat` (shared/model-tier.js, gebunden beim Job-Start); hier kommt nur der
// Claude-Effort dazu (`ai.claude.effort.bookchat`).
// Rückgabe: die Bag-Felder, die dieser Override setzt, oder null.
function _bookChatAiOverrides(effectiveProvider) {
  const p = effectiveProvider;
  if (p === 'claude') {
    // effort (output_config): low|medium|high|xhigh|max. Leer = Modell-Default (Opus 5.5:
    // medium, sonst high). lib/ai.js klemmt Tier-Mismatch automatisch auf high. Die drei
    // übrigen agentischen Chats setzen ihren Effort über `effortSettingKey` im Loop
    // (agentic-chat/helpers.js#applyChatEffort).
    const effort = String(appSettings.get('ai.claude.effort.bookchat') || '').trim();
    return effort ? { effort } : null;
  }
  return null;
}

// Override in den Job-Bag mischen (greift für alle Calls dieses Jobs gegen DIESEN
// Provider — der `provider` im Bag ist Teil des Vertrags). Stellt vorher die Stufe
// sicher (idempotent zur Queue). MUSS vor getContextConfigFor() laufen, damit das aiCfg
// (Token-Budget, Tool-Result-Cap) Fenster und Output-Cap des Chat-Modells reflektiert.
function _applyBookChatAiOverrides(effectiveProvider, logger) {
  bindJobTier('book-chat', effectiveProvider);
  const fields = _bookChatAiOverrides(effectiveProvider);
  if (!fields) return null;
  const bag = bindJobOverride(effectiveProvider, fields);
  logger.info(`Buch-Chat-Override (${effectiveProvider}): ${JSON.stringify(bag)}.`);
  return bag;
}

// ── Budget des klassischen Pfads ─────────────────────────────────────────────
// Der Buchtext bekommt, was nach System-Overhead, Figuren-Deckel, Frage, Verlauf und
// Gliederung vom Input-Budget übrig bleibt — nie mehr. Reicht der Rest nicht für
// einen Mindestanteil Buchtext, wird zuerst der Verlauf von vorn gekürzt (älteste
// Runden zuerst), dann die Gliederung weggelassen. Ein fester Boden darüber hinaus
// liesse den Prompt auf kleinen Kontextfenstern überlaufen.
// `minTextChars` (optional) ersetzt den Mindestanteil — «Nochmals mit ganzem Buch»
// verlangt so viel Platz, wie der Buchtext braucht, und opfert dafür Verlauf und
// Gliederung.
const MIN_TEXT_CHARS = 20000;
const MIN_TEXT_SHARE = 0.3;
const SYSTEM_OVERHEAD_CHARS = 8000;   // ~2k Tokens für System-Prompt-Overhead
function _fitClassicBudget({ inputBudgetChars, fixedChars, history, buildOutline, minTextChars = null }) {
  const want = minTextChars != null ? minTextChars : Math.min(MIN_TEXT_CHARS, Math.floor(inputBudgetChars * MIN_TEXT_SHARE));
  const len = (h) => h.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0);
  let hist = history.slice();
  let gliederung = buildOutline(Math.max(2000, Math.floor(inputBudgetChars * 0.08)));
  const avail = () => inputBudgetChars - fixedChars - len(hist) - (gliederung?.length || 0);
  while (avail() < want && hist.length) {
    hist.shift();
    while (hist.length && hist[0].role !== 'user') hist.shift();
  }
  let outlineDropped = false;
  if (avail() < want && gliederung) { gliederung = null; outlineDropped = true; }
  return {
    history: hist,
    historyChars: len(hist),
    historyTrimmed: history.length - hist.length,
    gliederung,
    outlineDropped,
    textBudget: Math.max(0, Math.floor(avail() * 0.98)),
  };
}

// Höchstes Textbudget des klassischen Pfads: ohne Verlauf und ohne Gliederung,
// nur System-Overhead, Figuren-Deckel und Frage reserviert.
function _fullTextCapacity(aiCfg, messageLen) {
  return Math.max(0, Math.floor((aiCfg.inputBudgetChars - SYSTEM_OVERHEAD_CHARS - figurenBlockChars(aiCfg) - messageLen) * 0.98));
}

/**
 * Kann «Nochmals mit ganzem Buch» hier überhaupt etwas bewirken — passt der
 * Buchtext in das höchste Textbudget des klassischen Pfads? Beide Pfade legen das
 * Ergebnis als context_info.fullPossible ab; die Karte zeigt den Knopf nur dann.
 * Nicht-fatal: im Zweifel false.
 */
async function fullBookPossible({ bookId, userEmail, aiCfg, messageLen }) {
  try {
    const chars = await _bookTextChars(bookId, `${bookId}:${userEmail}`);
    return chars > 0 && chars <= _fullTextCapacity(aiCfg, messageLen);
  } catch { return false; }
}

// Pro Frage gewählter Modus: steht als context_info.book_chat_mode an der User-
// Nachricht (POST /jobs/book-chat `mode`, routes/jobs/chat.js). 'full' = ganzes Buch.
function _requestedMode(userMsgId) {
  try {
    const row = db.prepare('SELECT context_info FROM chat_messages WHERE id = ?').get(userMsgId);
    const ci = row?.context_info ? JSON.parse(row.context_info) : null;
    return ci?.book_chat_mode === 'full' ? 'full' : null;
  } catch { return null; }
}

// Zeichenzahl des Buchtexts für die Volltext-Entscheidung. Quelle der Reihe nach:
// frischer Seiten-Cache (exakt), sonst page_stats — Seiten OHNE Stats-Zeile zählen
// nicht als 0, ihr Text wird live nachgemessen (eine Ladung nur für diese Seiten).
// page_stats zählt die einzeilige Form; der geladene Prompt-Text trägt Absätze und
// ist darum etwas länger. Die Schätzung liegt also leicht zu tief — runBookChatJob
// prüft nach dem Laden mit `liveChars` nach und fällt notfalls auf Stichworte zurück.
async function _bookTextChars(bookId, cacheKey) {
  const cached = bookPageCache.get(cacheKey);
  if (cached && Date.now() - cached.loadedAt < BOOK_PAGE_CACHE_TTL_MS) {
    return cached.pages.reduce((n, p) => n + p.text.length, 0);
  }
  const rows = listPagesWithStats(bookId);
  let chars = 0;
  const unknown = [];
  for (const r of rows) {
    if (r.has_stats) chars += r.chars || 0;
    else unknown.push({ id: r.page_id });
  }
  if (unknown.length) {
    const loaded = await contentStore.loadPagesBatch(unknown, null, { onError: () => null });
    for (const pd of loaded) chars += htmlToText(pd.html || '').trim().length;
  }
  return chars;
}

// Alle Abschnitte des Buchs in Lesereihenfolge — aus dem Seiten-Cache oder frisch
// über den Abschnitts-Leser (Text mit Absätzen). Füllt den Cache.
async function _loadAllPageTexts(bookId, cacheKey, jobId, jobSignal, userEmail) {
  const cached = bookPageCache.get(cacheKey);
  if (cached && Date.now() - cached.loadedAt < BOOK_PAGE_CACHE_TTL_MS) {
    updateJob(jobId, { statusText: 'job.phase.pagesFromCache', progress: 40 });
    return cached.pages;
  }
  updateJob(jobId, { statusText: 'job.phase.pageListLoading', progress: 8 });
  const gen = bookPageCacheGeneration(bookId);
  let sections;
  try { ({ sections } = await readSections(bookId, { all: true, userEmail, signal: jobSignal })); }
  catch (e) {
    if (e?.status) throw i18nError('job.error.contentStorePageList', { status: e.status });
    throw e;
  }
  updateJob(jobId, {
    statusText: 'job.phase.loadingPagesBatch',
    statusParams: { loaded: sections.length, total: sections.length },
    progress: 40,
  });
  const pageContents = sections
    .filter(sec => sec.text)
    .map(sec => ({ name: sec.title, id: sec.id, slug: sec.slug, book_slug: sec.bookSlug, text: sec.text }));
  // Nur ablegen, wenn während des Lesens nichts gespeichert wurde (storeBookPageCache).
  storeBookPageCache(cacheKey, bookId, pageContents, gen);
  return pageContents;
}

async function runBookChatJob(jobId, sessionId, userMsgId, message, userEmail) {
  const logger = makeJobLogger(jobId);
  const { buildBookChatSystemPrompt, buildGliederungBlock, SCHEMA_BOOK_CHAT, buildPendingTurn } = await getPrompts(userEmail);
  const effectiveProvider = resolveProvider({ userEmail });
  _applyBookChatAiOverrides(effectiveProvider, logger);
  const aiCfg = getContextConfigFor(effectiveProvider);
  // Verbrauch des KI-Calls, falls der Lauf danach ohne Antwort endet (Truncation):
  // landet dann über recordChatLedgerEntry im Ledger statt nirgends.
  let session = null;
  let spent = null;
  try {
    updateJob(jobId, { statusText: 'job.phase.preparing', progress: 5 });

    session = getSessionWithBookName(parseInt(sessionId), userEmail, 'book');
    if (!session) throw i18nError('job.error.sessionNotFound');
    logger.info(`Start: «${session.book_name || '-'}» session=${sessionId}, msg-len=${message.length}`);

    const { SYSTEM_BOOK_CHAT: bookChatSys, STOPWORDS: bookChatSW } = await getBookPrompts(session.book_id, userEmail);
    const bookChatStopwords = new Set(bookChatSW || []);

    const cacheKey = `${session.book_id}:${userEmail}`;
    const jobSignal = jobAbortControllers.get(jobId)?.signal;

    // ── Historien-Rolling-Window (Anker + letzte 10 Nachrichten) ────────────────
    // ── Dynamisches Text-Budget (seiten-unabhängig) ─────────────────────────────
    // aiCfg.inputBudgetChars = (context_window − max_tokens_out − Sicherheitspuffer) · chars_per_token
    // pro effektivem Provider. Davon Platz für System-Prompt, Figuren-Block, Frage,
    // Verlauf und Gliederung reservieren (_fitClassicBudget kürzt Verlauf/Gliederung,
    // wenn sonst kaum Buchtext Platz hätte).
    // Der Figuren-Block wird RESERVIERT, nicht geschätzt: er steht im selben Prompt
    // und war die Grösse, die den Call vor jedem Buchtext am Kontextfenster scheitern
    // liess. Reserviert wird sein Deckel (nicht die tatsächliche Länge) — der Block
    // entsteht erst unten, und ein zu knapp gerechnetes Textbudget ist teurer als ein
    // paar ungenutzte Zeichen.
    const FIGUREN_MAX_CHARS = figurenBlockChars(aiCfg);
    // Gliederung (Kapitel/Unterkapitel/Abschnitte in Lesereihenfolge): ordnet die
    // Auszüge im Buch ein. Gedeckelt auf einen Anteil des Budgets; ihre tatsächliche
    // Länge geht vom Textbudget ab (der Block steht schon fest).
    const outline = await contentStore.bookOutline(session.book_id);
    // Inhaltsangaben je Abschnitt (docs/inhaltsangaben.md) an der Gliederung, solange
    // ihr Deckel reicht — die Handlung des ganzen Buchs neben den Auszügen.
    const summaries = summaryMap(session.book_id);
    // «Nochmals mit ganzem Buch»: der Buchtext bekommt so viel Platz, wie er braucht —
    // Verlauf und Gliederung weichen. Passt er auch dann nicht, läuft das Retrieval
    // wie sonst und context_info.fullOverflow sagt es.
    const forceFull = _requestedMode(userMsgId) === 'full';
    // `turn`: die aktuelle Frage, davor gekennzeichnet die unbeantworteten der letzten
    // Stunde (abgebrochener Lauf); `turnText` dieselben ohne Kennzeichnung für Suche und Titel.
    const { history: priorHistory, turn, text: turnText } = splitCurrentTurn(buildAgenticHistory(session.id), message,
      { sessionId: session.id, formatTurn: buildPendingTurn });
    const bookChars = await _bookTextChars(session.book_id, cacheKey);
    const fullCapacity = _fullTextCapacity(aiCfg, turn.length);
    // `let`: stellt sich beim Laden heraus, dass der echte Text grösser ist als die
    // Stats sagten, gilt der gemessene Wert (sonst böte die Karte «ganzes Buch» erneut an).
    let fullPossible = bookChars > 0 && bookChars <= fullCapacity;
    const fit = _fitClassicBudget({
      inputBudgetChars: aiCfg.inputBudgetChars,
      fixedChars: SYSTEM_OVERHEAD_CHARS + FIGUREN_MAX_CHARS + turn.length,
      history: priorHistory,
      buildOutline: (maxChars) => buildGliederungBlock(outline, { maxChars, summaries }),
      minTextChars: forceFull && fullPossible ? Math.ceil(bookChars / 0.98) : null,
    });
    const { history: historyWithoutLast, historyChars, gliederung, textBudget: TEXT_CHAR_BUDGET } = fit;
    if (fit.historyTrimmed || fit.outlineDropped) {
      logger.info(`Budget knapp: ${fit.historyTrimmed} Verlaufs-Nachrichten gekürzt${fit.outlineDropped ? ', Gliederung weggelassen' : ''}.`);
    }

    // ── Retrieval: Volltext, Mini-RAG oder Keyword-Fallback ─────────────────────
    // Passt das ganze Buch ins Text-Budget, braucht es kein Retrieval: alle
    // Abschnitte gehen in den Prompt (retrievalMode 'full') — jede Auswahl wäre dort
    // nur ein Verlust. Die Grösse kommt aus page_stats, fehlende Stats werden live
    // gemessen (_bookTextChars); stellt sich beim Laden heraus, dass der Text doch
    // nicht passt (Stats veraltet), fällt der Lauf ins Retrieval und vermerkt das
    // als context_info.fullOverflow — nie still gekappte Kapitel unter dem Etikett
    // 'full'. Sonst zieht bei vollständigem Embedding-Index die semantische Pipeline
    // die bedeutungs-relevantesten Auszüge (Treffer-Chunks + Nachbarn, auf den
    // Live-Seitentext abgebildet; seit dem Indexlauf geänderte Seiten per Keyword
    // dazu). Fällt auf das Keyword-Scoring über alle Seiten zurück, wenn der Index
    // fehlt oder unvollständig ist, das Backend ausfällt oder die Anfrage keine
    // semantischen Treffer liefert. Der Grund steht in context_info.retrievalFallback.
    // Suchtext = Frage + letzte Runde (Folgefragen) — für Semantik UND Keyword-Scoring.
    // Aus dem UNGEKÜRZTEN Verlauf: die Budget-Kürzung gilt dem Prompt, nicht der Suche —
    // sonst verlöre eine Folgefrage gerade bei knappem Budget ihr Subjekt.
    const query = retrievalQuery(turnText, priorHistory);
    // Ein Scorer pro Suchtext (die Suchmuster entstehen einmal, nicht je Abschnitt).
    const scorers = new Map();
    const scoreText = (q, text) => {
      if (!scorers.has(q)) scorers.set(q, _makeKeywordScorer(q, bookChatStopwords));
      return scorers.get(q)(text);
    };
    let selectedPages = [];
    let usedChars = 0;
    let totalPages = 0;
    let freshPages = 0;
    let pageContents = null;
    let retrievalMode = bookChars > 0 && bookChars <= TEXT_CHAR_BUDGET ? 'full' : 'keyword';
    let fullOverflow = forceFull && retrievalMode !== 'full';
    if (retrievalMode === 'full') {
      pageContents = await _loadAllPageTexts(session.book_id, cacheKey, jobId, jobSignal, userEmail);
      const liveChars = pageContents.reduce((n, p) => n + p.text.length, 0);
      if (liveChars > fullCapacity) fullPossible = false;
      if (liveChars > TEXT_CHAR_BUDGET) {
        retrievalMode = 'keyword';
        fullOverflow = true;
        logger.info(`Volltext passt nicht (${liveChars} > ${TEXT_CHAR_BUDGET} Zeichen, Stats ${bookChars}) – Retrieval.`);
      }
    }
    let retrievalFallback = retrievalMode === 'full' || embed.isEnabled() ? null : 'disabled';

    if (retrievalMode !== 'full' && embed.isEnabled()) {
      updateJob(jobId, { statusText: 'job.phase.selectingPages', progress: 20 });
      try {
        const sem = await selectPassagesSemantic(
          session.book_id, query, TEXT_CHAR_BUDGET, jobSignal, { userEmail, scoreText },
        );
        if (sem.status === 'ok') {
          ({ selectedPages, usedChars, totalPages, freshPages } = sem);
          retrievalMode = 'semantic';
        } else {
          retrievalFallback = sem.status;
          logger.info(`Semantisches Retrieval: ${sem.status === 'no_index' ? 'Index fehlt/unvollständig' : 'keine Treffer'} – Keyword-Scoring.`);
        }
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        retrievalFallback = 'error';
        logger.warn(`Semantisches Retrieval fehlgeschlagen (${e.message}) – Fallback auf Keyword-Scoring.`);
      }
    }

    if (retrievalMode !== 'semantic') {
      if (!pageContents) pageContents = await _loadAllPageTexts(session.book_id, cacheKey, jobId, jobSignal, userEmail);

      // ── Volltext oder Relevanz-Scoring + Seitenauswahl ───────────────────────
      updateJob(jobId, { statusText: 'job.phase.selectingPages', progress: 42 });
      if (retrievalMode === 'full') {
        selectedPages = pageContents.map(p => ({ ...p }));
        usedChars = selectedPages.reduce((n, p) => n + p.text.length, 0);
      } else {
        ({ selectedPages, usedChars } = _selectKeywordPages(pageContents, {
          query, budget: TEXT_CHAR_BUDGET, score: (text) => scoreText(query, text),
        }));
      }
      totalPages = pageContents.length;
    }

    // Auswahl nach Relevanz, Darstellung in Lesereihenfolge mit Kapitelpfad.
    const pageNodes = new Map();
    for (const n of outline) if (n.type === 'page') pageNodes.set(n.id, { ord: pageNodes.size, path: n.path });
    selectedPages = selectedPages
      .map(p => ({ ...p, chapter_path: contentStore.formatChapterPath(pageNodes.get(p.id)?.path) }))
      .sort((a, b) => (pageNodes.get(a.id)?.ord ?? Infinity) - (pageNodes.get(b.id)?.ord ?? Infinity));

    logger.info(
      `Kontext: ${selectedPages.length}/${totalPages} ${retrievalMode === 'semantic' ? 'Auszüge' : 'Seiten'} ` +
      `(${usedChars}/${TEXT_CHAR_BUDGET} Zeichen, Hist ${Math.round(historyChars / 1000)}k Zeichen, ` +
      `Retrieval=${retrievalMode}${freshPages ? `, ${freshPages} seit Indexlauf geänderte per Keyword` : ''}).`
    );

    // ── System-Prompt + KI-Aufruf ───────────────────────────────────────────────
    const figuren = getFiguren(session.book_id, userEmail);
    const review  = getLatestReview(session.book_id, userEmail);
    const systemPrompt = buildBookChatSystemPrompt(session.book_name || '', selectedPages, figuren, review, bookChatSys,
      { excerpt: retrievalMode === 'semantic', figurenMaxChars: FIGUREN_MAX_CHARS, gliederung });
    const contextInfo = {
      pages:      selectedPages.map(p => ({ name: p.name, id: p.id, slug: p.slug, book_slug: p.book_slug })),
      totalPages,
      retrievalMode,
      ...(retrievalFallback ? { retrievalFallback } : {}),
      ...(fullOverflow ? { fullOverflow: true } : {}),
      ...(forceFull ? { fullRequested: true } : {}),
      fullPossible,
      ...(freshPages ? { freshPages } : {}),
      ...(fit.historyTrimmed ? { historyTrimmed: fit.historyTrimmed } : {}),
      figuren:    figuren.length > 0,
      review:     !!review,
    };

    const aiMessages = [...historyWithoutLast, { role: 'user', content: turn }];

    updateJob(jobId, { statusText: 'job.phase.aiReply', progress: 50 });

    const onProgress = ({ chars, tokIn }) => {
      const updates = { progress: Math.min(97, 50 + Math.round(chars / 50)) };
      if (tokIn > 0)  updates.tokensIn  = tokIn;
      if (chars > 0)  updates.tokensOut = Math.floor(chars / aiCfg.charsPerToken);
      updateJob(jobId, updates);
    };

    // Kein cacheLastMessage: der System-Prompt (Block 2: keyword-selektierte
    // Seiten) ändert sich jede Runde, das würde den Messages-Cache ohnehin
    // invalidieren. Gecacht wird nur der stabile Block 1 (System/Figuren/Review).
    const aiRes = await callAIChat(aiMessages, systemPrompt, onProgress, null, jobSignal, undefined, SCHEMA_BOOK_CHAT, chatTemperature());
    const { text, truncated, tokensIn, tokensOut, cacheReadIn = 0, cacheCreationIn = 0, cacheCreation1hIn = 0, provider, model, genDurationMs } = aiRes;
    // Job-State auf echte Provider-Werte setzen (Ollama/Llama melden prompt_tokens
    // erst am Streaming-Ende; ohne diesen Update bleibt die Status-Anzeige auf
    // einem Zwischenstand und weicht von der DB-Nachricht ab).
    updateJob(jobId, { tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn });
    spent = { provider, model, tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn };
    if (truncated) throw i18nError('job.error.aiTruncated', { max: aiCfg.maxTokensOut, tokIn: tokensIn, tokOut: tokensOut, total: tokensIn + tokensOut });

    const { antwort: rawAntwort, fallback } = _parseChatResponse(text, aiRes, logger);
    // Schweizer Buch ohne ß: Antwort auf ss (lib/swiss-spelling-book.js).
    const antwort = (await swissSpellingForBook(session.book_id, userEmail))
      ? swissChatOutput({ antwort: rawAntwort }).antwort : rawAntwort;
    if (fallback) {
      logger.warn('Buch-Chat-Antwort kein valides JSON – Rohtext (gesäubert) wird gespeichert.');
    }

    // Assistant-Nachricht in DB speichern (vorschlaege=NULL)
    const assistantNow = new Date().toISOString();
    const bookChatTps = (genDurationMs != null && tokensOut > 0) ? tokensOut / (genDurationMs / 1000) : null;
    const asstMsgResult = db.prepare(`
      INSERT INTO chat_messages (session_id, role, content, tokens_in, tokens_out, cache_read_in, cache_creation_in, cache_creation_1h_in, provider, model, tps, context_info, created_at)
      VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(session.id, antwort, tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn, provider, model, bookChatTps, JSON.stringify(contextInfo), assistantNow);
    spent = null;
    db.prepare('UPDATE chat_sessions SET last_message_at = ? WHERE id = ?').run(assistantNow, session.id);
    recordChatLedgerForMessage(asstMsgResult.lastInsertRowid);
    const sessionTitle = await generateSessionTitle({ session, userMessage: turnText, assistantAnswer: antwort, provider: effectiveProvider, logger, signal: jobSignal });
    completeJob(jobId, {
      session_id: session.id,
      user_message_id: userMsgId,
      assistant_message_id: asstMsgResult.lastInsertRowid,
      tokensIn, tokensOut,
      pagesUsed: selectedPages.length,
      pagesTotal: totalPages,
      proposals: 0,
      ...(sessionTitle ? { sessionTitle } : {}),
    }, bookChatTps, `«${session.book_name || '-'}» session=${sessionId}, ${selectedPages.length}/${totalPages} Seiten`);
  } catch (e) {
    if (spent && session) {
      recordChatLedgerEntry({
        jobId, userEmail, kind: 'book', bookId: session.book_id, ...spent,
        provider: spent.provider || effectiveProvider,
      });
    }
    if (e.name !== 'AbortError') logger.error(`Fehler: ${e.message}`, { stack: e.stack });
    failJob(jobId, e);
  }
}

// Der agentische Pfad (Tool-Use-Loop) liegt in ./book-chat-agent.js. Er braucht
// runBookChatJob (Rückfall) und die Overrides von hier — darum lädt der Dispatcher
// ihn erst beim Aufruf (sonst zirkulärer require mit halbfertigen Exports).
function _agent() { return require('./book-chat-agent'); }

// Pfadwahl haengt am EFFEKTIVEN Provider (KI-Profil aus app_users.ai_profile_id vor
// globalem `ai.provider`), nicht am globalen Setting: ein auf openai-compat
// uebersteuerter User landete bei global=claude sonst im Claude-Pfad. userEmail ist im
// Dispatch-Pfad vorhanden; ohne Argument zieht resolveProvider den User aus dem
// ALS-Context des Job-Workers.
//
// Ob ueberhaupt Werkzeuge gehen, entscheidet `providerSupportsTools`
// (lib/ai/config.js) — dieselbe Frage, die auch der Dispatch in lib/ai/core.js
// stellt. Zwei verschiedene Fragen an dieser Stelle hiessen: Job waehlt den
// agentischen Pfad, und der erste Call wirft «Tool-Use nicht unterstuetzt».
// `mode='agent'` erzwingt nichts, was der Provider nicht kann — es schaltet nur den
// klassischen Pfad als Alternative aus.
function _bookChatUseAgent(userEmail) {
  const provider = resolveProvider({ userEmail });
  const mode = String(appSettings.get('jobs.book_chat.mode') || 'auto').toLowerCase();
  if (mode === 'classic') return false;
  return providerSupportsTools(provider);
}

// Dispatcher: wählt zwischen Agent-Pfad und klassischem Pfad.
//
// «Nochmals mit ganzem Buch» (book_chat_mode 'full') läuft immer klassisch: das ist
// der Pfad, der den ganzen Buchtext in einen Prompt legt. Der agentische Loop hat
// kein Gegenstück — er liest kapitelweise über Werkzeuge und deckelt pro Antwort.
function runBookChatJobDispatch(jobId, sessionId, userMsgId, message, userEmail) {
  if (_requestedMode(userMsgId) !== 'full' && _bookChatUseAgent(userEmail)) {
    return _agent().runBookChatJobAgent(jobId, sessionId, userMsgId, message, userEmail);
  }
  return runBookChatJob(jobId, sessionId, userMsgId, message, userEmail);
}

module.exports = {
  runBookChatJob, runBookChatJobDispatch, _applyBookChatAiOverrides, _fitClassicBudget, _bookTextChars,
  fullBookPossible, _requestedMode, _makeKeywordScorer, _selectKeywordPages,
  get runBookChatJobAgent() { return _agent().runBookChatJobAgent; },
};
