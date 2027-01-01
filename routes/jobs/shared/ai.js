'use strict';
const {
  callAI, parseJSON, CHARS_PER_TOKEN, getContextConfigFor, resolveProvider,
  providerClass, effectiveProviderClass, normalizeTier, _resolveClaudeModel,
  estimatePromptTokens, assertPromptFitsContext,
} = require('../../../lib/ai');
const { takeAiUsage } = require('../../../lib/ai/partial-usage');
const { _connErrorCode } = require('../../../lib/ai/shared');
const { costUsd } = require('../../../lib/pricing');
const logger = require('../../../logger');
const appSettings = require('../../../lib/app-settings');
const { stripDiagramBlocks, stripTagsKeepPunctuation, summarizeTableBlocks, markMsgThreads } = require('../../../lib/html-text');
const { jobAbortControllers } = require('./state');
const { updateJob, i18nError, fmtTok } = require('./jobs');
const { createThinkPhase } = require('./think-phase');
const { checkSharedPrefixCache } = require('./cache-break');
const { beginCallLog, markCallStarted, endCallLog, failCallLog, withCallLabel } = require('./call-log');

// Transient-Klassifikator: Claude-Streams droppen gelegentlich mid-flight als
// 'terminated' (Undici-Socket-Reset) oder werden vom Hard-Timeout (`AI_TIMEOUT`)
// nach `ai.claude.timeout_ms` abgebrochen. Beides ist nicht-fatal: ein erneuter
// Versuch erwischt typischerweise einen warmen Anthropic-Prompt-Cache (von
// parallelen oder vorhergehenden Chunks geschrieben) und laeuft deutlich
// schneller durch. JSON-Parse-Failures (Modell-Output) sind dagegen
// deterministisch → kein Retry.
function _isTransientAiError(e) {
  if (!e) return false;
  if (e.code === 'AI_TIMEOUT' || e.code === 'AI_CONNECT_FAILED') return true;
  // Mitten im Stream abgerissene Verbindung (Provider wirft sie als i18n-Key mit
  // dem Original-Fehler als `cause`, lib/ai/shared.js#providerError).
  if (e.code === 'AI_STREAM_INTERRUPTED') return true;
  const msg = (e.message || '').toLowerCase();
  if (msg.includes('terminated')) return true;
  if (String(e.cause?.message || '').toLowerCase().includes('terminated')) return true;
  // Netzwerk-Ursache (Verbindung/DNS/Timeout via _connErrorCode, dazu Socket-Drop)
  // direkt oder eine Ebene tiefer (Provider wickeln fetch-Fehler als `cause`).
  for (const c of [e.cause, e.cause?.cause]) {
    if (c && (_connErrorCode(c) || /UND_ERR_SOCKET|other side closed/i.test(String(c.code || c.message || '')))) return true;
  }
  return false;
}

/** Fuehrt `fn` aus und retried bei transient AI-Fehlern (max. `tries`-1 Re-Versuche).
 *  AbortError wird sofort weitergereicht; deterministische Fehler ebenfalls. */
async function retryOnTransientAi(fn, { tries = 2, log = null, label = '' } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    // Label für die Logzeile je KI-Call (./call-log.js), Wiederholung erkennbar.
    const callLabel = label ? (attempt > 1 ? `${label} (Versuch ${attempt})` : label) : null;
    try { return await withCallLabel(callLabel, fn); }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      if (!_isTransientAiError(e) || attempt === tries) throw e;
      lastErr = e;
      if (log) log.warn(`${label || 'AI-Call'} transient (${e.message}) – Retry ${attempt}/${tries - 1}.`);
    }
  }
  throw lastErr;
}

// ── Lokaler-Provider-kompatibler Promise.allSettled-Ersatz ────────────────────
// Ollama und Llama verarbeiten Requests sequenziell. Bei parallelen Calls mit
// grossem Kontext läuft der VRAM voll → fetch failed. Daher serialisieren.
//
// Claude-Multi-Pass mit vielen Chunks (grosse Bücher, 11+ Chunks) trifft sonst
// Anthropic-TPM-Limits → einige Streams kommen als „terminated" zurück. Optional
// `opts.concurrency` (Default: unbegrenzt) cappt parallele Calls; `opts.warmup`
// (Default: false) lässt den ERSTEN Thunk seriell laufen, bevor der Rest startet
// — der Erst-Call schreibt den Prompt-Cache, Folge-Calls greifen den Cache-Hit
// und sind ~10× günstiger + viel kürzer (kleinerer TPM-Burst).
async function settledAll(thunks, opts = {}) {
  // Klassen-SSoT: lib/ai/config.js#effectiveProviderClass — openai-compat mit
  // Cloud-Schalter laeuft hier parallel (gedeckelt via max_parallel-Semaphore).
  // Am EFFEKTIVEN Provider dieses Users (KI-Profil vor globalem ai.provider), nicht
  // an der Instanz-Einstellung: sonst faehrt ein Claude-User seriell, weil global
  // Ollama eingestellt ist — und ein Ollama-User parallel in den VRAM-Ueberlauf.
  const isLocal = effectiveProviderClass() === 'local';
  if (isLocal) {
    const results = [];
    for (const fn of thunks) {
      try { results.push({ status: 'fulfilled', value: await fn() }); }
      catch (e) {
        if (e.name === 'AbortError') throw e;
        results.push({ status: 'rejected', reason: e });
      }
    }
    return results;
  }

  const settle = async (fn) => {
    try { return { status: 'fulfilled', value: await fn() }; }
    catch (e) {
      if (e.name === 'AbortError') throw e;
      return { status: 'rejected', reason: e };
    }
  };

  const results = new Array(thunks.length);
  let nextIdx = 0;

  if (opts.warmup && thunks.length > 1) {
    results[0] = await settle(thunks[0]);
    nextIdx = 1;
  }

  const concurrency = Math.max(1, opts.concurrency || thunks.length);
  const remaining = thunks.length - nextIdx;
  if (remaining <= 0) return results;
  const workerCount = Math.min(concurrency, remaining);

  const worker = async () => {
    while (true) {
      const i = nextIdx++;
      if (i >= thunks.length) return;
      results[i] = await settle(thunks[i]);
    }
  };
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

// ── HTML-Entity-Dekodierung ──────────────────────────────────────────────────
// Single-Pass-Dekoder: jede Entity wird genau einmal aufgelöst, damit
// `&amp;#39;` (literal: &#39;) nicht versehentlich zu `'` re-decodiert wird.
const HTML_NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '–', mdash: '—', hellip: '…',
  laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”',
  bdquo: '„', sbquo: '‚',
  auml: 'ä', Auml: 'Ä', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü',
  szlig: 'ß', shy: '', copy: '©', reg: '®', trade: '™',
  euro: '€', deg: '°',
};

// Token-Sparkur fürs Buchtext-Preprocessing (claude-only).
// Wird nach loadPageContents auf jede Seite angewendet, BEVOR fullBookText oder
// Multi-Pass-Chunks gebaut werden – damit P1 und P8 byte-identischen Buchtext
// sehen (Cache-Read in P8 trifft den 1h-Block aus P1).
// Greift Reste, die htmlToText nicht entfernt: unbekannte HTML-Entities,
// Zero-Width-Zeichen, weiche Trennstriche, Mehrfach-Leerzeichen.
const _PROMPT_ENTITY_MAP = {
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', bull: '•', middot: '·',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', sbquo: '‚', bdquo: '„',
  apos: "'", prime: '′', Prime: '″',
  times: '×', divide: '÷', plusmn: '±', minus: '−',
};

// Entity-Decoder der drei Text-Varianten unten. Numerische Referenzen (&#x2014;,
// &#8212;) werden immer aufgelöst, benannte nur, wenn sie in `map` stehen — eine
// unbekannte Entity bleibt wörtlich stehen statt zu verschwinden. Ungültige
// Codepoints (Range/`fromCodePoint`-Wurf) fallen ebenfalls auf den Rohtext
// zurück. Die drei Aufrufer unterscheiden sich nur in `map`.
function _decodeEntities(str, map) {
  return str.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]+));/g, (m, hex, dec, name) => {
    const raw = hex !== undefined ? hex : dec;
    if (raw !== undefined) {
      const cp = parseInt(raw, hex !== undefined ? 16 : 10);
      if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10FFFF) {
        try { return String.fromCodePoint(cp); } catch { return m; }
      }
      return m;
    }
    return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : m;
  });
}

function cleanPageTextForAi(text) {
  return _decodeEntities(text || '', _PROMPT_ENTITY_MAP)
    .replace(/[​-‍﻿]/g, '')
    .replace(/­/g, '')
    .replace(/ /g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

// DIAGRAMME FALLEN IN BEIDEN VARIANTEN RAUS, vor dem Tag-Strip. Diagramm-
// Notation ist nirgends Prosa (docs/diagramme.md, Invariante 7) — und dieser
// Pfad ist der teuerste Ort, an dem sie es waere:
//   - `flowchart TD` / `A[Ausgangslage] --> B{Entscheidung}` kostet echte
//     Input-Tokens in jedem Job, der Buchtext schickt (Komplettanalyse, Review,
//     Redundanz, Lektorat) — waehrend die dem User gezeigte Schaetzung
//     (`page_stats.tok`, aus lib/html-text.js) sie korrekt nicht enthaelt. Die
//     beiden Zahlen sollen nicht auseinanderlaufen.
//   - Das Lektorat meldete Findings auf dem Quelltext. Wird so ein Finding
//     angewendet, schreibt der Ersatz mitten in den Diagramm-Code.
//   - loadPageContents (./loader) speist damit auch den Embedding-Index
//     (routes/jobs/embed-index.js): Diagramm-Notation wurde zur semantisch
//     auffindbaren Passage, waehrend die FTS-Haelfte derselben Hybrid-Suche sie
//     ausschneidet (lib/search.js → htmlToPlainText). Zwei Indexe auf zwei
//     verschiedenen Texten.
// Ausschnitt-Regex ist die SSoT aus lib/html-text.js — keine Kopie hier.
// Der Tag-Strip ist `stripTagsKeepPunctuation` (dort): Tags → Wortgrenze, aber
// kein Leerzeichen an Satzzeichen — sonst sähe die KI hinter `</a>` einen
// Leerraum, den der Editor nicht rendert, und meldete ihn als Grammatikfehler.
// Nachrichtenverlauf-Optionen beider Varianten (lib/html-text.js#markMsgThreads):
// `langCode` = Sprache der Marken, immer die Buchsprache des Jobs
// (shared/index.js#bookTextOpts); `msgRows` = Zeilenart jeder Verlaufszeile im
// Text (Komplettanalyse, komplett/book-text.js#komplettTextOpts);
// `msgMarks: false` = ohne Marken (Embedding-Index).
function htmlToText(html, { msgRows = false, langCode = 'de', msgMarks = true } = {}) {
  return _decodeEntities(stripTagsKeepPunctuation(summarizeTableBlocks(markMsgThreads(stripDiagramBlocks(html), { rows: msgRows, langCode, marks: msgMarks }))), HTML_NAMED_ENTITIES)
    .replace(/\s+/g, ' ').trim();
}

// Absatz-erhaltende HTML→Text-Variante für Lektorat-Prompts. Während
// `htmlToText` (oben) Absatzgrenzen einebnet — Tags → Space, danach jeder
// Whitespace-Lauf → ein Space —, behält diese Variante Blockgrenzen als `\n\n`
// (und `<br>` als `\n`). Why: die Dialogformat-Regel „Sprecherwechsel → neuer
// Absatz" ist nur gegen Absatzgrenzen prüfbar; in der einzeiligen Variante kann
// die KI den Umbruch gar nicht sehen und meldet jeden Sprecherwechsel als
// fehlenden Umbruch. Block-Tags: p, div, li, h1-h6, blockquote, pre, ul, ol,
// figure, figcaption, table, tr, section, article. Inline-Tags werden weiterhin
// zu Space — nur Blockgrenzen tragen einen Umbruch. Entspricht damit der Sicht
// des Lektorat-Prompts, der die Seite als Prosa mit Absätzen liest.
// Der Tag-Strip ist derselbe `stripTagsKeepPunctuation` wie in `htmlToText`: eine
// Tag-Grenze ist Wortgrenze, aber kein Leerzeichen an einem Satzzeichen — ein
// Link mit Punkt heisst im Prompt `Asianometry.`, nicht `Asianometry .`.
// Verlauf-Optionen `langCode`/`msgRows`/`msgMarks` wie bei `htmlToText`;
// `tableRows` gibt Tabellen als Zeilentext statt als «[Tabelle …]»-Kurzform aus
// (Finetune-Export: Trainingsziele tragen den echten Inhalt, keine Marke).
function htmlToTextForPrompt(html, { langCode = 'de', msgRows = false, msgMarks = true, tableRows = false } = {}) {
  return _decodeEntities(
    stripTagsKeepPunctuation(summarizeTableBlocks(markMsgThreads(stripDiagramBlocks(html), { langCode, rows: msgRows, marks: msgMarks }), { rows: tableRows })
      .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|ul|ol|figure|figcaption|table|tr|section|article)\s*>/gi, '\n\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<hr\s*\/?>/gi, '\n\n')), HTML_NAMED_ENTITIES)
    // Nur Läufe echter Spaces zusammenfassen: geschütztes Leerzeichen plus Space ist
    // ein gerendertes Doppel-Leerzeichen und bleibt für das Modell sichtbar (ein
    // übernehmbarer Befund). Tag-Grenzen neben Leerraum fügen keinen hinzu
    // (lib/html-text.js#stripTagsKeepPunctuation). Beispiel: «Geil.\u00A0 Ich»
    .replace(/ {2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^[ \t]+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

// Konvertiert eine SYSTEM_*_BLOCKS-Variante (String oder Array aus prompts/core.js)
// in ein Anthropic-Block-Array mit konfigurierbarem Default-TTL. Idempotent für
// Array-Eingaben (TTL-Hints der Eingabe bleiben erhalten). Nutzung in Multi-Block-
// Jobs, die zusätzliche Cache-Blöcke (z.B. Buchtext) prependen wollen:
//
//   const sysBlocks = [bookSystemBlock, ...toSystemBlocks(sys.SYSTEM_X_BLOCKS, '1h')];
//
// Für einfache Job-Sites ohne zusätzliche Blöcke ist der Helper nicht nötig —
// aiCall/callAI verarbeiten String und Array transparent.
function toSystemBlocks(blocksOrString, defaultTtl) {
  if (Array.isArray(blocksOrString)) return blocksOrString;
  if (!blocksOrString) return [];
  return [{ text: blocksOrString, ttl: defaultTtl }];
}

// Mindestabstand zwischen zwei updateJob-Calls aus dem Streaming-onProgress.
// Reduziert Event-Loop-Last bei parallelen KI-Streams; die Live-Anzeige ruckelt
// in der Praxis bei 200 ms nicht sichtbar.
const PROGRESS_THROTTLE_MS = 200;
// Output-Deckel für Jobs mit kurzer JSON-Antwort. Adaptives Thinking zählt gegen
// max_tokens; ein knapp auf die Antwortlänge gesetzter Deckel wird schon von der
// Denkphase aufgebraucht, und die Antwort bricht ab (stop=max_tokens). Der Deckel
// kostet nichts — abgerechnet wird nur, was tatsächlich generiert wird.
const SHORT_ANSWER_MAX_TOKENS = 16000;

// Kosten-Aufschlüsselung pro Call-Klasse.
//
// WARUM: das ai_cost_ledger schreibt EINE Zeile pro Job (bewusst — siehe
// db/cost-ledger.js). Damit sieht man, dass ein Komplettanalyse-Lauf teuer war, aber
// nicht WO: Extraktion, Konsolidierung, Kontinuität und Erzählprofil laufen alle in
// demselben Job. Ohne diese Zuordnung ist jede Optimierung Raten — und der Effekt
// einer Änderung (z.B. Extraktion auf ein günstigeres Tier) nicht nachweisbar.
//
// Aggregiert wird in `tok.byPhase` (in-memory, pro Job), NICHT als zweite
// Ledger-Zeile: zwei Schreibpfade würden die Kosten doppelt zählen.
// Der Bucket kommt aus `tier.label`; Calls ohne Label landen unter 'other'.
//
// Läuft VOR dem truncated-Guard — bewusst: Anthropic berechnet die Tokens eines
// abgebrochenen Calls trotzdem, sie gehören also in die Aufschlüsselung. Deshalb
// darf die Buchhaltung aber auch NIEMALS werfen: ein Fehler hier würde die
// eigentliche Job-Exception (z.B. job.error.aiTruncated) verschlucken und durch
// eine unverständliche ersetzen. Gleiche Regel wie in db/cost-ledger.js.
function _recordCallCost(tok, tier, provider, m) {
  try { _recordCallCostUnsafe(tok, tier, provider, m); }
  catch (e) { logger.warn(`Kosten-Aufschluesselung uebersprungen: ${e.message}`); }
}

function _recordCallCostUnsafe(tok, tier, provider, m) {
  if (!tok) return;
  const { model: tierModel, label } = normalizeTier(tier);
  const model = provider === 'claude' ? _resolveClaudeModel(tierModel) : null;
  const usd = costUsd({
    provider, model,
    tokensIn: m.tokensIn, tokensOut: m.tokensOut,
    cacheReadIn: m.cacheReadIn, cacheCreationIn: m.cacheCreationIn,
    cacheCreation1hIn: m.cacheCreation1hIn,
    webSearches: m.webSearches,
  });
  const bucket = label || 'other';
  tok.byPhase = tok.byPhase || {};
  const e = tok.byPhase[bucket] || (tok.byPhase[bucket] = {
    calls: 0, tokensIn: 0, tokensOut: 0, cacheReadIn: 0, cacheCreationIn: 0, usd: 0, ms: 0, models: [],
  });
  e.calls += 1;
  e.tokensIn += m.tokensIn || 0;
  e.tokensOut += m.tokensOut || 0;
  e.cacheReadIn += m.cacheReadIn || 0;
  e.cacheCreationIn += m.cacheCreationIn || 0;
  e.usd += usd;
  e.ms += m.genDurationMs || 0;
  if (model && !e.models.includes(model)) e.models.push(model);
}

/** Aufbereitete Kosten-Aufschlüsselung fürs Job-Result: teuerster Bucket zuerst,
 *  USD auf Cent gerundet (rohe Floats blähen das Result-JSON auf). Gibt null,
 *  wenn kein Call ein Label trug — also nur noch für Jobs, die gar keine Buckets
 *  setzen. Die Komplettanalyse labelt alle ihre Calls (SSoT
 *  routes/jobs/komplett/cost-labels.js); bei lokalen Providern stehen die Buckets
 *  darum ebenfalls da, nur mit usd = 0 (Calls/Tokens/Sekunden bleiben aussagekräftig). */
function summarizeCostByPhase(tok) {
  const src = tok?.byPhase;
  if (!src || !Object.keys(src).length) return null;
  const phases = Object.entries(src)
    .map(([phase, e]) => ({
      phase, calls: e.calls,
      tokensIn: e.tokensIn, tokensOut: e.tokensOut,
      cacheReadIn: e.cacheReadIn, cacheCreationIn: e.cacheCreationIn,
      cacheBreaks: e.cacheBreaks || 0,
      usd: Math.round(e.usd * 100) / 100,
      seconds: Math.round(e.ms / 1000),
      models: e.models.slice(),
    }))
    .sort((a, b) => b.usd - a.usd);
  const totalUsd = Math.round(phases.reduce((s, p) => s + p.usd, 0) * 100) / 100;
  return { phases, totalUsd };
}

/** Einzeiler für das Job-Log: `extract 21c 512K↓ cache w511K/r0 $12.40 (claude-sonnet-5) | …`.
 *  `cache w…/r…` (Prompt-Cache geschrieben/gelesen) steht nur bei Buckets mit Cache-Verkehr;
 *  ein Write weit über der Buchgrösse oder `!N Brüche` heisst: der geteilte Präfix trug nicht. */
function formatCostByPhase(summary) {
  if (!summary) return '';
  return summary.phases
    .map(p => {
      const cache = (p.cacheCreationIn || p.cacheReadIn)
        ? ` cache w${fmtTok(p.cacheCreationIn || 0)}/r${fmtTok(p.cacheReadIn || 0)}` : '';
      const breaks = p.cacheBreaks ? ` !${p.cacheBreaks} Brüche` : '';
      return `${p.phase} ${p.calls}c ${fmtTok(p.tokensOut)}↓${cache}${breaks} $${p.usd.toFixed(2)}${p.models.length ? ` (${p.models.join('+')})` : ''}`;
    })
    .join(' | ');
}

// Verbrauch EINES Calls auf die Job-Summe `tok` und die Kosten-Aufschlüsselung buchen;
// liefert die Felder für updateJob (endJobRun schreibt sie ins Ledger). Auch für
// abgebrochene Calls (lib/ai/partial-usage.js): sie sind bezahlt, und ohne Buchung
// stünde nur der Live-Zwischenstand da — ohne Cache-Aufteilung, nach einem Retry gar nichts.
function _bookCall(tok, tier, provider, m) {
  tok.in += m.tokensIn;
  tok.out += m.tokensOut;
  tok.cacheRead = (tok.cacheRead || 0) + (m.cacheReadIn || 0);
  tok.cacheCreate = (tok.cacheCreate || 0) + (m.cacheCreationIn || 0);
  tok.cacheCreate1h = (tok.cacheCreate1h || 0) + (m.cacheCreation1hIn || 0);
  if (m.genDurationMs != null) tok.ms += m.genDurationMs;
  _recordCallCost(tok, tier, provider, m);
  return {
    tokensIn: tok.in, tokensOut: tok.out,
    cacheReadIn: tok.cacheRead, cacheCreationIn: tok.cacheCreate, cacheCreation1hIn: tok.cacheCreate1h,
    tokensPerSec: tok.ms > 0 ? tok.out / (tok.ms / 1000) : null,
  };
}

// Hilfsfunktion: callAI aufrufen, Token-Zähler akkumulieren, Job aktualisieren.
// fromPct/toPct: optionaler Fortschrittsbereich – während des Streamings wird der Balken
// von fromPct auf toPct gefüllt (basierend auf akkumulierten Output-Zeichen vs. dynExpectedChars).
// outputRatio: erwartetes Output/Input-Verhältnis für dynamische Recalibrierung (Default 0.2).
//   Sobald tokIn bekannt ist (Claude: message_start; Ollama: erster Chunk), wird dynExpectedChars
//   auf max(staticFallback, tokIn * 4 * outputRatio) gesetzt.
// maxTokens: explizites Token-Limit (überschreibt die expectedChars-Formel). null = globalMax.
// tier: Per-Call-Claude-Tier — nackter Modellname ODER `{ model, effort, label }`
//   (normalizeTier in lib/ai/shared.js). `label` klassifiziert den Call für die
//   Kosten-Aufschlüsselung in `tok.byPhase` → job.result.costByPhase.
// onStart: optionaler Hook, feuert einmal, sobald der Provider die Input-Tokens meldet
//   (Claude: message_start = die Antwort streamt). Ab dann ist ein Cache-Eintrag dieses
//   Calls lesbar — der Lektorat-Split schickt die übrigen Stücke erst danach los.
// prompt: String oder (nur Claude) Content-Block-Array mit cache_control.
// label: optionaler Name des Calls für die Logzeile je Call (./call-log.js), z.B.
// «objektiv 3/7»; ohne Label nennt die Zeile das Tier-Label und die Job-Phase.
async function aiCall(jobId, tok, prompt, system, fromPct, toPct, expectedChars = 3000, outputRatio = 0.2, maxTokens = null, provider = undefined, jsonSchema = null, tier = undefined, onStart = null, label = null, abortSignal = null) {
  let dynExpectedChars = expectedChars;
  let calibrated = false;
  // Eindeutige ID für diesen Call – wird in tok.inflight eingetragen wenn vorhanden
  // (tok.inflight ist ein Map, der nur vom komplett-analyse-Job gesetzt wird, damit
  // bei parallelen Kapitel-Calls die Live-Anzeige alle in-flight-Tokens summiert.)
  const callId = Symbol();
  const callLog = beginCallLog(jobId, { label, tierLabel: normalizeTier(tier).label, prompt, system });
  // Throttle: updateJob höchstens alle PROGRESS_THROTTLE_MS. Bei parallelen Streams
  // (Komplettanalyse) feuert onProgress sonst hunderte Mal/s pro Call und belastet
  // den Event-Loop, sodass andere Clients Requests verzögert bedient werden.
  // Kalibrierung läuft ungedrosselt – sie ist einmalig und braucht die erste tokIn-Meldung.
  // Finale Werte werden nach callAI-Ende ohnehin explizit gesetzt.
  let lastUpdateMs = 0;
  // Denk-Phase (adaptives Thinking, nur Claude): der Provider meldet den Beginn eines
  // Thinking-Blocks, das Ende ist der erste Text. Weitergereicht an den optionalen
  // Hook `tok.onThinking(callId, on)` — der Job entscheidet selbst, ob und wie er die
  // Phase anzeigt; ohne Hook bleibt die Statuszeile unberührt. Ungedrosselt: zwei
  // Übergänge pro Call.
  // Balken-Kurve der Denkphase: ./think-phase.js.
  let lastChars = 0;
  const hasRange = !!tok.progressRange || (fromPct != null && toPct != null);
  const think = createThinkPhase({
    onTick: hasRange ? () => updateJob(jobId, { progress: progressValue(lastChars) }) : null,
  });
  const callFraction = (chars) => think.fraction(chars / dynExpectedChars);
  const progressValue = (chars) => {
    if (tok.progressRange) {
      // Mehrere Teil-Calls (Lektorat-Split: K Objektiv-Läufe + 1 Stil-Lauf) teilen
      // sich EINEN Fortschrittsbereich. Jeder Call meldet seine eigene Fraktion;
      // der Balken zeigt den Mittelwert über alle erwarteten Calls
      // (progressRange.total) – additiv statt konkurrierend, damit parallele Streams
      // den Balken nicht hin- und herspringen lassen (analog tok.inflight).
      tok.progressParts.set(callId, callFraction(chars));
      const { from, to, total } = tok.progressRange;
      const sum = [...tok.progressParts.values()].reduce((s, v) => s + v, 0);
      return Math.round(from + (to - from) * Math.min(1, sum / total));
    }
    if (fromPct != null && toPct != null) {
      return Math.round(fromPct + (toPct - fromPct) * callFraction(chars));
    }
    return null;
  };
  const setThinking = (on) => {
    if (think.set(on)) tok.onThinking?.(callId, on);
  };
  const onProgress = ({ chars, tokIn, thinking }) => {
    if (thinking) setThinking(true);
    else if (think.active && chars > 0) setThinking(false);
    lastChars = chars;
    if (tokIn > 0) markCallStarted(callLog);
    if (onStart && tokIn > 0) { const fn = onStart; onStart = null; fn(); }
    if (!calibrated && tokIn > 0) {
      dynExpectedChars = Math.max(expectedChars, Math.round(tokIn * 4 * outputRatio));
      calibrated = true;
    }
    const now = Date.now();
    if (now - lastUpdateMs < PROGRESS_THROTTLE_MS) return;
    lastUpdateMs = now;

    const updates = {};
    const progress = progressValue(chars);
    if (progress != null) updates.progress = progress;
    if (tok.inflight) {
      const entry = tok.inflight.get(callId) || { tokIn: 0, outEst: 0 };
      tok.inflight.set(callId, {
        tokIn:   tokIn > 0  ? tokIn              : entry.tokIn,
        outEst:  chars > 0  ? Math.floor(chars / CHARS_PER_TOKEN) : entry.outEst,
      });
      const vals = [...tok.inflight.values()];
      if (tokIn > 0) updates.tokensIn  = tok.in  + vals.reduce((s, v) => s + v.tokIn,  0);
      if (chars > 0) updates.tokensOut = tok.out + vals.reduce((s, v) => s + v.outEst, 0);
    } else {
      if (tokIn > 0) updates.tokensIn  = tok.in  + tokIn;
      if (chars > 0) updates.tokensOut = tok.out + Math.floor(chars / CHARS_PER_TOKEN);
    }
    if (Object.keys(updates).length) updateJob(jobId, updates);
  };
  // Output-Ceiling pro Call aus dem TATSAECHLICHEN Provider dieses Calls ableiten,
  // nicht aus dem globalen MAX_TOKENS_OUT (= ai.claude.max_tokens_out). Sonst klemmt
  // der Claude-Cap auch openai-compat/ollama-Jobs runter (z.B. 8000), obwohl der Admin
  // ai.openai-compat.max_tokens_out hoeher gesetzt hat → vorzeitige Truncation.
  // WICHTIG: undefined `provider` zuerst auflösen – exakt so, wie callAI es intern tut
  // (provider || resolveProvider()). Sonst fiele getContextConfigFor auf 'claude' zurück,
  // während callAI den echten Provider (z.B. openai-compat) anspricht → Cap und Call
  // divergieren und der Output wird vorzeitig auf den Claude-Default gekappt.
  const effProvider = provider || resolveProvider();
  const aiCfg = getContextConfigFor(effProvider);
  const providerMaxOut = aiCfg.maxTokensOut;
  const maxTokensOverride = maxTokens != null
    ? Math.min(maxTokens, providerMaxOut)
    : providerMaxOut;
  // Preflight: geschaetzter Input + Output-Cap muessen ins Kontextfenster passen —
  // VOR dem Netzwerk-Call, sonst kommt die Antwort als undurchsichtiger Provider-400
  // (llama.cpp/vLLM) oder als still gekuerzter Prompt (Ollama) zurueck, mitten im Job.
  // Hier, weil ALLE Job-Calls durch aiCall laufen und effProvider/maxTokensOverride
  // an dieser Stelle schon aufgeloest sind. Wirft `job.error.aiContextOverflow`.
  assertPromptFitsContext({
    provider: effProvider,
    cfg: aiCfg,
    maxTokensOut: maxTokensOverride,
    estTokIn: estimatePromptTokens([prompt, system], aiCfg.charsPerToken),
  });
  // Abbruch: der Job (Abbrechen-Knopf) und optional ein eigenes Signal des Aufrufers
  // (Lektorat: scheitert ein Teil-Call eines Abschnitts, enden die übrigen).
  const jobSignal = jobAbortControllers.get(jobId)?.signal;
  const signal = abortSignal && jobSignal ? AbortSignal.any([jobSignal, abortSignal]) : (abortSignal || jobSignal);
  let aiRes;
  try {
    aiRes = await callAI(prompt, system, onProgress, maxTokensOverride, signal, effProvider, jsonSchema, tier);
  } catch (err) {
    const paid = takeAiUsage(err);
    if (paid) updateJob(jobId, _bookCall(tok, tier, effProvider, paid));
    failCallLog(callLog, err, effProvider, paid);
    throw err;
  } finally {
    setThinking(false);
    // Auch auf dem Fehlerpfad räumen: ein geworfener Call (Abbruch, Timeout,
    // Provider-Fehler) liesse sonst seinen Streaming-Zwischenstand im geteilten
    // `inflight`-Topf stehen — jeder folgende Progress-Tick der parallelen Calls
    // zählte die toten Tokens weiter mit (retryOnTransientAi, settledAll).
    tok.inflight?.delete(callId);
  }
  endCallLog(callLog, aiRes, effProvider);
  const { text, truncated, stopReason, tokensIn, tokensOut, cacheReadIn = 0, cacheCreationIn = 0, cacheCreation1hIn = 0, genDurationMs } = aiRes;
  const finalUpdates = _bookCall(tok, tier, effProvider, {
    tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn, genDurationMs,
  });
  if (checkSharedPrefixCache(tok, system, { cacheReadIn, cacheCreationIn })) {
    const label = normalizeTier(tier).label || 'other';
    if (tok.byPhase?.[label]) tok.byPhase[label].cacheBreaks = (tok.byPhase[label].cacheBreaks || 0) + 1;
    logger.warn(`Cache-Bruch im geteilten 1h-Präfix (${label}): ${fmtTok(cacheCreationIn)} neu geschrieben, ${fmtTok(cacheReadIn)} gelesen — derselbe Block lief in diesem Job schon.`);
  }
  if (tok.progressRange) {
    // Dieser Teil-Call ist fertig → volle Fraktion, Balken um sein Segment vorrücken.
    tok.progressParts.set(callId, 1);
    const { from, to, total } = tok.progressRange;
    const sum = [...tok.progressParts.values()].reduce((s, v) => s + v, 0);
    finalUpdates.progress = Math.round(from + (to - from) * Math.min(1, sum / total));
  }
  updateJob(jobId, finalUpdates);
  if (truncated) throw aiTruncatedError(maxTokensOverride, tokensIn, tokensOut);
  // Ablehnung (auch nach einem Refusal-Fallback): der Text ist leer oder bricht ab —
  // eigener Fehler statt eines Parse-Fehlers oder eines «Pflichtfeld fehlt» am Aufrufer.
  if (stopReason === 'refusal') throw i18nError('job.error.aiRefusal');
  // Structured Outputs ohne Schema-Treffer (Opus/Sonnet 5.6+): der Text ist ein
  // Bruchstück — vor parseJSON werfen, sonst macht jsonrepair daraus Teil-Daten.
  if (stopReason === 'schema_enforcement_failed') throw i18nError('job.error.aiSchemaFailed');
  // Leere Antwort trotz regulärem Ende: eigener Fehler mit stop_reason statt eines
  // Parse-Fehlers über 0 Zeichen (der nur eine leere Datei in ai_parse_fails/ hinterlässt).
  if (!text || !text.trim()) throw i18nError('job.error.aiEmpty', { stop: stopReason || '-', tokOut: tokensOut });
  return parseJSON(text);
}

// Erkennt den Output-Cap-Fehler, den aiCall bei `truncated` wirft — für Aufrufer,
// die dann halbieren oder einzeln nachfragen statt den Job scheitern zu lassen.
function isAiTruncated(e) {
  return e?.message === 'job.error.aiTruncated';
}

// Der Output-Cap-Fehler selbst: ein Ort für Key und Parameter. `max` = der
// Output-Deckel des Calls.
function aiTruncatedError(max, tokIn, tokOut) {
  return i18nError('job.error.aiTruncated', { max, tokIn, tokOut, total: tokIn + tokOut });
}

// Chat-Call ohne aiCall fertig: Job-Status auf die echten Provider-Tokens setzen
// (der Stream meldet nur Zwischenstände, Ollama/Llama die Eingabe erst am Ende) und
// den Verbrauch liefern — der Aufrufer hält ihn für den Ledger-Rückfall im catch
// und wirft `aiTruncatedError` erst danach.
function settleAiUsage(jobId, aiRes) {
  const { tokensIn, tokensOut, cacheReadIn = 0, cacheCreationIn = 0, cacheCreation1hIn = 0, provider, model } = aiRes;
  updateJob(jobId, { tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn });
  return { provider, model, tokensIn, tokensOut, cacheReadIn, cacheCreationIn, cacheCreation1hIn };
}

// Chat-Call geworfen (Timeout, Abbruch): sein Verbrauch in derselben Form, sonst null.
function settleFailedUsage(jobId, err) {
  const paid = takeAiUsage(err);
  return paid ? settleAiUsage(jobId, paid) : null;
}

// Fortschritt eines gestreamten Chat-Calls ab 50 % (davor lief die Kontext-Suche):
// Balken über die Zeichen, dazu der Token-Zwischenstand. Der Abschnitts-Chat hat
// eine eigene Kurve mit Denkphase (chat/page-chat.js).
function chatStreamProgress(jobId, aiCfg) {
  return ({ chars, tokIn }) => {
    const u = { progress: Math.min(97, 50 + Math.round(chars / 50)) };
    if (tokIn > 0) u.tokensIn = tokIn;
    if (chars > 0) u.tokensOut = Math.floor(chars / aiCfg.charsPerToken);
    updateJob(jobId, u);
  };
}

module.exports = {
  settledAll,
  isAiTruncated, aiTruncatedError, settleAiUsage, settleFailedUsage, chatStreamProgress,
  retryOnTransientAi, _isTransientAiError,
  HTML_NAMED_ENTITIES, _PROMPT_ENTITY_MAP,
  cleanPageTextForAi, htmlToText, htmlToTextForPrompt,
  PROGRESS_THROTTLE_MS,
  SHORT_ANSWER_MAX_TOKENS,
  aiCall,
  toSystemBlocks,
  summarizeCostByPhase, formatCostByPhase,
  // Kosten-Bucket für Calls, die nicht durch aiCall laufen können (Tool-Loops mit
  // Server-Tools, z.B. der Faktencheck mit web_search). Wirft nie.
  recordCallCost: _recordCallCost,
};
