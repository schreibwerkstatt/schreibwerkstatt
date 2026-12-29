'use strict';
// Ausschnitte der Such-Karte (GET /search/semantic) und der Fundstellen-Jobs
// (lib/anchor-snippet.js, `wholePassage`): die Stelle der Passage mit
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
const { centeredSnippet, snippetCandidates, passageWindows } = require('./snippet-window');

// Die Treffer stehen schon fest, der Ausschnitt ist nur ihre Anzeige: länger als
// das wartet die Suche nicht darauf. Eigene Frist statt `rerank.timeout_ms`, weil
// ein Abbruch über das Signal den Breaker der Suche nicht öffnet (lib/rerank.js).
const DEADLINE_MS = 2000;

/**
 * @param {{ text?: string }[]} hits
 * @param {string} query
 * @param {number} maxChars
 * @param {{ signal?: AbortSignal, timings?: object, deadlineMs?: number,
 *   wholePassage?: boolean, background?: boolean }} [opts] `wholePassage`: der
 *   Reranker sieht immer alle Fenster der Passage, nicht nur die mit den meisten
 *   Anfrage-Wörtern (die bleiben der Rückfall ohne Reranker). Für lange Anfragen
 *   aus Name + Beschreibung, in denen einzelne Wörter wenig über die Stelle sagen.
 *   `background`: Dosierung der Hintergrund-Jobs (lib/rerank.js). timings trägt danach
 *   `snippets` (ms) und `snippetWindows` (bewertete Fenster), wenn bewertet wurde
 * @returns {Promise<{ snippet: string, start: number, end: number }[]>} je Treffer
 */
async function snippetsForHits(hits, query, maxChars, { signal, timings, deadlineMs = DEADLINE_MS, wholePassage = false, background = false } = {}) {
  const options = hits.map(h => (wholePassage ? passageWindows(h.text, maxChars) : snippetCandidates(h.text, query, maxChars)));
  const out = options.map(o => o[0]);
  const done = new Set();
  // Rückfall erst rechnen, wenn der Reranker nicht entschieden hat.
  const byWords = () => {
    if (wholePassage) options.forEach((o, i) => { if (o.length > 1 && !done.has(i)) out[i] = centeredSnippet(hits[i].text, query, maxChars); });
    return out;
  };
  const cands = options.flatMap((o, hit) => (o.length > 1 ? o.map(win => ({ hit, win })) : []));
  if (!cands.length || !rerank.isEnabled()) return byWords();
  const t0 = performance.now();
  const limit = timeoutSignal(deadlineMs, signal);
  try {
    const order = await rerank.rerank(query, cands.map(c => c.win.snippet), { signal: limit.signal, background });
    for (const { index } of order) { // absteigend nach Relevanz
      const c = cands[index];
      if (!c || done.has(c.hit)) continue;
      done.add(c.hit);
      out[c.hit] = c.win;
    }
  } catch (e) {
    const late = limit.timeoutSignal.aborted && !signal?.aborted;
    if (!late && (e?.name === 'AbortError' || signal?.aborted)) throw e;
    if (!e?.breakerOpen) logger.warn(`[snippet] Ausschnitte ohne Reranker, nehme die erste Stelle: ${e.message}`);
  }
  if (timings) {
    timings.snippets = Math.round(performance.now() - t0);
    timings.snippetWindows = cands.length;
  }
  return byWords();
}

module.exports = { snippetsForHits };
