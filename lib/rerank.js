'use strict';
// Reranker-Client (self-hosted, OpenAI/Jina-kompatibler /v1/rerank-Endpunkt,
// z.B. LocalAI, HuggingFace TEI). Cross-Encoder-Nachordnung der Freitext-
// Kandidaten aus der semantischen Suche: bewertet (query, document)-Paare direkt
// statt über Vektor-Distanz → schärfere Relevanz als die Retrieval-Stufe allein.
// Reiner Netz-Adapter wie lib/embed.js — keine Prompt-/JSON-Logik. Host/Model/Key
// kommen aus app_settings (rerank.*) und verlassen den Server nie. Konsument:
// lib/semantic-retrieval.js. Fällt der Endpunkt aus, greift dort still die RRF-/
// Cosinus-Reihenfolge (non-fatal, wie veraPDF beim PDF-Export) — ausser für
// Aufrufer, die `strictRerank` verlangen (speichernde Anker-Jobs).

const appSettings = require('./app-settings');
const logger = require('../logger');
const { fetchWithTimeout, withRetry } = require('./http-util');

// Dosierung wie beim Embedding-Client (lib/embed.js#embedQuery):
//   - Anfrage-Pfad (Such-Karte, Chats): ein Mensch wartet — höchstens ein Retry
//     mit kurzem linearem Abstand, danach Breaker. Sonst wartete die erste Suche
//     bei hängendem Endpunkt vier Timeouts lang, bevor die RRF-Reihenfolge greift.
//   - Hintergrund (`background`: Motiv-Scan, Beat-/Figuren-Anker, Kontinuitäts-
//     Beleg): niemand wartet — die Retries des Index-Laufs mit wachsendem Backoff
//     (embed#_indexDelayMs, zusammen gut 80 s = Container-Neustart samt Modell-
//     Laden), Breaker weder gelesen noch gesetzt. Sonst scheiterte jeder strikte
//     Anker-Lauf, der in einen nächtlichen Neustart fällt.
const QUERY_RETRIES = 1;
const BACKGROUND_RETRIES = 4;
const RETRY_BASE_MS = 800;

// Retry bei transienten Backend-Aussetzern (Netz-Blip, Neustart, 429/5xx).
// Nicht-transiente Fehler (HTTP 4xx ausser 429, echter Job-Cancel) werfen sofort.
function _withRetry(fn, { retries = QUERY_RETRIES, baseMs = RETRY_BASE_MS, delayMs, signal, label = '' } = {}) {
  return withRetry(fn, {
    retries, baseMs, signal,
    ...(delayMs ? { delayMs } : {}),
    onRetry: (e, n) => logger.warn(`Rerank-Retry ${n}/${retries}${label ? ` (${label})` : ''}: ${e.message}`),
  });
}

function _retryOpts({ probe, background }) {
  if (probe) return { retries: 0 };
  if (background) return { retries: BACKGROUND_RETRIES, delayMs: require('./embed')._indexDelayMs };
  return { retries: QUERY_RETRIES, baseMs: _testing.retryBaseMs };
}

// Reranking setzt aktivierte semantische Suche voraus (es ordnet deren Kandidaten
// nach) — ohne Embedding-Index gibt es nichts zu reranken.
function isEnabled() {
  const embed = require('./embed');
  return !!appSettings.get('rerank.enabled')
    && !!String(appSettings.get('rerank.host') || '').trim()
    && embed.isEnabled();
}

function getConfig() {
  return {
    host: String(appSettings.get('rerank.host') || '').trim().replace(/\/$/, ''),
    model: String(appSettings.get('rerank.model') || 'bge-reranker-v2-m3').trim(),
    apiKey: String(appSettings.get('rerank.api_key') || '').trim(),
    timeoutMs: parseInt(appSettings.get('rerank.timeout_ms'), 10) || 30000,
    topN: parseInt(appSettings.get('rerank.top_n'), 10) || 30,
    minScore: Number(appSettings.get('rerank.min_score')) || 0,
    batchSize: parseInt(appSettings.get('rerank.batch_size'), 10) || 32,
  };
}

// Parst die /v1/rerank-Antwort (Jina/Cohere-Schema) → [{ index, score }]
// absteigend. Akzeptiert `results` oder `data`; Score aus `relevance_score` oder
// `score`; `index` verweist auf die Dokument-Position (nicht die Array-Position).
// Ungültige/ausserhalb-des-Bereichs liegende Indizes werden verworfen (defensiv
// gegen fehlerhafte Backends), Duplikate auf denselben Index ebenfalls.
function _parseRerankResponse(json, nDocs) {
  const results = Array.isArray(json?.results) ? json.results
    : Array.isArray(json?.data) ? json.data
    : null;
  if (!results) throw new Error('Rerank-Antwort ohne results-Array.');
  const seen = new Set();
  const out = [];
  for (const r of results) {
    const ix = Number.isInteger(r?.index) ? r.index : null;
    if (ix == null || ix < 0 || ix >= nDocs || seen.has(ix)) continue;
    const score = typeof r.relevance_score === 'number' ? r.relevance_score
      : typeof r.score === 'number' ? r.score
      : null;
    if (score == null || !Number.isFinite(score)) continue;
    seen.add(ix);
    out.push({ index: ix, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

async function _post(host, model, apiKey, timeoutMs, query, documents, signal) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  let resp;
  try {
    resp = await fetchWithTimeout(`${host}/v1/rerank`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, query, documents }),
      signal,
    }, timeoutMs);
  } catch (e) {
    if (signal && signal.aborted) throw e;
    const err = new Error(`Rerank-Endpunkt nicht erreichbar (${host}): ${e.message}`);
    err.retriable = true;
    throw err;
  }

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    const err = new Error(`Rerank-Endpunkt HTTP ${resp.status}: ${body.slice(0, 300)}`);
    err.retriable = resp.status === 429 || resp.status >= 500;
    throw err;
  }
  let json;
  try { json = await resp.json(); }
  catch (e) {
    if (signal && signal.aborted) throw e;
    // Timeout oder Abriss mitten im Body → transient wie auf der Netz-Ebene.
    const err = new Error(`Rerank-Antwort nicht lesbar: ${e.message}`);
    err.retriable = true;
    throw err;
  }
  return _parseRerankResponse(json, documents.length);
}

// Teilt documents in Pakete zu höchstens batchSize, bewertet sie nacheinander
// über postBatch(slice) → [{ index, score }] (index relativ zum Paket) und führt
// sie zu einer absteigenden Liste mit globalen Indizes zusammen. Backends wie
// HuggingFace TEI weisen Anfragen über ihrer max-client-batch-size mit 422 ab,
// unabhängig von rerank.top_n. Ein Cross-Encoder bewertet jedes (Anfrage,
// Dokument)-Paar für sich — Scores verschiedener Pakete sind direkt vergleichbar.
// Nacheinander statt parallel: das Backend teilt sich die GPU mit Embeddings.
async function _rerankBatched(documents, batchSize, postBatch) {
  const size = Math.max(1, batchSize | 0);
  const out = [];
  for (let off = 0; off < documents.length; off += size) {
    const part = await postBatch(documents.slice(off, off + size));
    for (const r of part) out.push({ index: r.index + off, score: r.score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

// Circuit-Breaker: ist der Endpunkt nach allen Retries weiterhin transient weg
// (Host down, Proxy liefert 5xx), scheitert jeder weitere Aufruf für
// BREAKER_COOLDOWN_MS sofort, statt erneut die volle Retry-Kette zu laufen.
// Ein Anker-Job mit 90 Anfragen liefe sonst 90-mal dieselbe Kette, bloss um
// denselben Ausfall festzustellen. Nach Ablauf probiert der nächste Aufruf den
// Endpunkt wieder; ein Erfolg schliesst beide Breaker.
// Zwei Zustände, weil die Kette verschieden lang ist:
//   - _openUntil  — gesetzt vom Anfrage-Pfad (ein Retry). Liest nur der Anfrage-
//     Pfad: ein kurzer Aussetzer während einer Suche darf keinen Hintergrund-Lauf
//     überspringen lassen, der einen Container-Neustart abwarten würde.
//   - _bgOpenUntil — gesetzt vom Hintergrund erst nach der langen Kette (~80 s):
//     dann ist der Endpunkt wirklich weg, nicht im Neustart. Lesen beide Pfade.
const BREAKER_COOLDOWN_MS = 60_000;
let _openUntil = 0;
let _bgOpenUntil = 0;
// Test-Stellschraube: Unit-Tests verkürzen das Retry-Backoff, statt Sekunden zu warten.
const _testing = { retryBaseMs: RETRY_BASE_MS };

function _breakerOpenError(until) {
  const err = new Error(`Reranker nach Ausfall pausiert (noch ${Math.ceil((until - Date.now()) / 1000)} s).`);
  err.rerankDown = true;
  err.breakerOpen = true;
  return err;
}

// Rerankt documents gegen query → [{ index, score }] absteigend. Leere Eingabe
// → []. Grosse Pools gehen in Paketen zu rerank.batch_size raus. Wirft bei
// hartem Backend-Fehler in irgendeinem Paket (Aufrufer fängt und fällt auf die
// Retrieval-Reihenfolge zurück). Ein Ausfall des Endpunkts trägt `rerankDown`.
// `probe` (Admin-Test): ohne enabled-Schalter (Host muss gesetzt sein), ohne
// Retry und ohne einen Breaker zu lesen oder zu setzen — ein Test vor dem
// Einschalten soll schnell antworten und den Betrieb nicht pausieren.
// `background` (Hintergrund-Jobs): Retries des Index-Laufs, eigener Breaker
// (siehe oben und QUERY_RETRIES/BACKGROUND_RETRIES).
async function rerank(query, documents, { signal, probe = false, background = false } = {}) {
  if (!probe && !isEnabled()) throw new Error('Reranker nicht konfiguriert (rerank.enabled/host).');
  const docs = Array.isArray(documents) ? documents : [];
  if (!docs.length) return [];
  if (!probe) {
    const until = background ? _bgOpenUntil : Math.max(_openUntil, _bgOpenUntil);
    if (Date.now() < until) throw _breakerOpenError(until);
  }
  const { host, model, apiKey, timeoutMs, batchSize } = getConfig();
  if (!host) throw new Error('rerank.host nicht gesetzt.');
  const clean = docs.map(d => String(d == null ? '' : d));
  const q = String(query == null ? '' : query);
  try {
    const out = await _rerankBatched(clean, batchSize, part => _withRetry(
      () => _post(host, model, apiKey, timeoutMs, q, part, signal),
      { signal, label: `${part.length} docs`, ..._retryOpts({ probe, background }) },
    ));
    if (!probe) _resetBreaker();
    return out;
  } catch (e) {
    if (!probe && e?.retriable && !(signal && signal.aborted)) {
      const until = Date.now() + BREAKER_COOLDOWN_MS;
      if (background) _bgOpenUntil = until; else _openUntil = until;
      e.rerankDown = true;
    }
    throw e;
  }
}

function _resetBreaker() { _openUntil = 0; _bgOpenUntil = 0; }

module.exports = {
  isEnabled, getConfig, rerank, _parseRerankResponse, _withRetry, _rerankBatched,
  _resetBreaker, _testing, _post,
};
