'use strict';
// Suche nach einem Beat im Buchtext: der gemeinsame Suchtext und die
// «wahrscheinlichsten Stellen» für Beats ohne Beleg (Popover am roten Badge).
// Den gespeicherten Ist-Index schreibt der Job routes/jobs/beat-anchor.js.

const retrieval = require('./semantic-retrieval');
const { anchorFigureScope } = require('../db/plot');
const { pageTitle } = require('../db/content-names');
const { makeLiveSnippets, pickSnippets } = require('./anchor-snippet');
const { ALL_PASSAGES, bestPerEntity, withSummaryScope, splitSummaries, orderWithSummaries } = require('./anchor-passages');

const CANDIDATE_LIMIT = 3;

/** Suchtext eines Beats: Titel + Beschreibung ('' = nichts zu suchen). */
function beatQuery(beat) {
  return [beat.titel, beat.beschreibung].map(s => String(s || '').trim()).filter(Boolean).join('. ');
}

/**
 * Die wahrscheinlichsten Abschnitte eines Beats, auch wenn sie das Rerank-Tor
 * nicht erreichen (`rerankGate: false`: der Reranker ordnet nur). Ein Lese-
 * Angebot, kein Beleg — nichts davon wird gespeichert oder gezählt.
 * @returns {Promise<Array<{ page_id, page_name, snippet }>>}
 */
async function beatCandidates(bookId, beat, { userEmail, signal } = {}) {
  const query = beatQuery(beat);
  if (!query) return [];
  const scope = anchorFigureScope(beat.figure_ids);
  const restrictTo = scope && scope.page.length ? withSummaryScope({ page: scope.page }) : null;
  const hits = await retrieval.semanticQuery(bookId, query, {
    kinds: ['page', 'summary'], ...ALL_PASSAGES, user: userEmail, signal, rerankGate: false,
    ...(restrictTo ? { restrictTo } : {}),
  });
  const { text, summaries } = splitSummaries(hits);
  // Erst ordnen, dann schneiden: die Inhaltsangabe darf einen Abschnitt in die
  // kurze Liste heben. Live-Auszüge darum nur aus den vordersten.
  const ranked = orderWithSummaries(await bestPerEntity(text.filter(h => h.semScore != null), h => h.text), summaries);
  const live = makeLiveSnippets(bookId);
  const out = [];
  for (const { h } of ranked) {
    if (out.length >= CANDIDATE_LIMIT) break;
    const page = pageTitle(h.entity_id);
    const snippet = page && await live(h);
    if (snippet) out.push({ page_id: h.entity_id, page_name: page.title, snippet });
  }
  return pickSnippets(out, query, { signal });
}

module.exports = { beatQuery, beatCandidates, CANDIDATE_LIMIT };
