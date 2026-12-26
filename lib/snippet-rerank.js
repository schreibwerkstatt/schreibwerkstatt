'use strict';
// Ausschnitte der Such-Karte (GET /search/semantic): die Stelle der Passage mit
// den Anfrage-Wörtern (lib/snippet-window.js). Wo die Wörter nicht entscheiden,
// wählt der Reranker unter den Kandidaten — bei mehreren gleichwertigen
// Fundstellen und in Passagen ohne jedes Anfrage-Wort. Die findet die sinngemässe
// Suche gerade über die Bedeutung; ihr Anfang hat mit der Anfrage oft nichts zu tun.
//
// 3–4 ms je bewertetes Fenster. Reranker aus oder ausgefallen → der erste
// Kandidat, die Suche antwortet trotzdem.

const rerank = require('./rerank');
const logger = require('../logger');
const { timeoutSignal } = require('./http-util');
const { snippetCandidates } = require('./snippet-window');

// Die Treffer stehen schon fest, der Ausschnitt ist nur ihre Anzeige: länger als
// das wartet die Suche nicht darauf. Eigene Frist statt `rerank.timeout_ms`, weil
// ein Abbruch über das Signal den Breaker der Suche nicht öffnet (lib/rerank.js).
const DEADLINE_MS = 2000;

/**
 * @param {{ text?: string }[]} hits
 * @param {string} query
 * @param {number} maxChars
 * @param {{ signal?: AbortSignal, timings?: object }} [opts] timings trägt danach
 *   `snippets` (ms) und `snippetWindows` (bewertete Fenster), wenn bewertet wurde
 * @returns {Promise<{ snippet: string, start: number, end: number }[]>} je Treffer
 */
async function snippetsForHits(hits, query, maxChars, { signal, timings, deadlineMs = DEADLINE_MS } = {}) {
  const options = hits.map(h => snippetCandidates(h.text, query, maxChars));
  const out = options.map(o => o[0]);
  const cands = options.flatMap((o, hit) => (o.length > 1 ? o.map(win => ({ hit, win })) : []));
  if (!cands.length || !rerank.isEnabled()) return out;
  const t0 = performance.now();
  const limit = timeoutSignal(deadlineMs, signal);
  try {
    const order = await rerank.rerank(query, cands.map(c => c.win.snippet), { signal: limit.signal });
    const done = new Set();
    for (const { index } of order) { // absteigend nach Relevanz
      const c = cands[index];
      if (!c || done.has(c.hit)) continue;
      done.add(c.hit);
      out[c.hit] = c.win;
    }
  } catch (e) {
    const late = limit.timeoutSignal.aborted && !signal?.aborted;
    if (!late && (e?.name === 'AbortError' || signal?.aborted)) throw e;
    if (!e?.breakerOpen) logger.warn(`[search] Ausschnitte ohne Reranker, nehme die erste Stelle: ${e.message}`);
  }
  if (timings) {
    timings.snippets = Math.round(performance.now() - t0);
    timings.snippetWindows = cands.length;
  }
  return out;
}

module.exports = { snippetsForHits };
