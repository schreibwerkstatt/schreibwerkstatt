'use strict';
// Passagen-Auswahl der Ist-Index-Suche (Beat-Anker, Kandidatenliste). Gefragt wird
// mit ALLEN Passagen eines Abschnitts, gezählt wird je Abschnitt/Szene die beste.
// Why: mit nur einer Passage je Abschnitt entscheidet der Cosinus, welche der
// Reranker überhaupt sieht — in einem langen Abschnitt ist das oft eine
// thematisch nahe, nicht die, in der das Ereignis steht.

const { createPacer } = require('./yield-loop');

// `topK` zählt hier Passagen, nicht Orte; der Deckel begrenzt die Reranker-Last.
const ALL_PASSAGES = { topK: 400, perEntity: Infinity, minChunkGap: 1 };

const _num = v => (v == null ? -Infinity : v);
// Bewertete Treffer zuerst (Cross-Encoder), dann der rohe Cosinus.
function byRelevance(a, b) {
  return (_num(b.rerankScore) - _num(a.rerankScore) || 0) || (_num(b.semScore) - _num(a.semScore) || 0);
}

/**
 * Je (kind, entity_id) die beste Passage, die noch im Text steht, beste zuerst.
 * @param {Array} hits Treffer aus semanticQuery (mehrere je Entität erlaubt)
 * @param {(hit) => (string|null|Promise<string|null>)} snippetFor null = Passage
 *   nicht mehr im Text → die nächstbeste derselben Entität rückt nach
 * @param {number} limit Deckel auf die Zahl der Entitäten
 * @returns {Promise<Array<{ h: object, snippet: string }>>}
 */
async function bestPerEntity(hits, snippetFor, limit = Infinity) {
  const out = new Map();
  const pace = createPacer(); // snippetFor liest je Treffer einen ganzen Abschnitt
  for (const h of [...hits].sort(byRelevance)) {
    if (out.size >= limit) break;
    await pace();
    const key = occKey(h.kind, h.entity_id);
    if (out.has(key)) continue;
    const snippet = await snippetFor(h);
    if (snippet != null) out.set(key, { h, snippet });
  }
  return [...out.values()];
}

// ── Inhaltsangaben (Kind `summary`, entity_id = page_id) ────────────────────
// Sie erzählen das Geschehen, das die Prosa oft nur umschreibt, und sagen darum
// zuverlässiger, WELCHER Abschnitt gemeint ist. Sie sind aber kein Beleg am Text:
// sie ordnen nur, erzeugen keinen Treffer und ändern keinen gespeicherten Wert.

/** Suchbereich um die Inhaltsangaben derselben Abschnitte erweitern. */
function withSummaryScope(restrictTo) {
  return restrictTo ? { ...restrictTo, summary: restrictTo.page || [] } : null;
}

/** Treffer in { text, summaries: Map page_id → bester Rerank-Wert } trennen. */
function splitSummaries(hits) {
  const text = [];
  const summaries = new Map();
  for (const h of hits) {
    if (h.kind !== 'summary') { text.push(h); continue; }
    const id = Number(h.entity_id);
    if (h.rerankScore != null && h.rerankScore > _num(summaries.get(id))) summaries.set(id, h.rerankScore);
  }
  return { text, summaries };
}

/** `[{ h, … }]` neu ordnen: Rang = besserer Wert aus Text und Inhaltsangabe. */
function orderWithSummaries(candidates, summaries) {
  if (!summaries.size) return candidates;
  const rank = ({ h }) => (h.kind === 'page'
    ? Math.max(_num(h.rerankScore), _num(summaries.get(Number(h.entity_id))))
    : _num(h.rerankScore));
  return [...candidates].sort((a, b) => (rank(b) - rank(a) || 0) || byRelevance(a.h, b.h));
}

/** Schlüssel eines Orts (Abschnitt oder Szene) — ein Ort zählt je Eintrag einmal. */
function occKey(kind, entityId) { return `${kind}:${entityId}`; }

/** Fundstelle in der Form, die die Occurrence-Tabellen schreiben. */
function toOcc(kind, entityId, score, snippet, source, rerankScore = null, learning = null) {
  const isPage = kind === 'page';
  return { kind, pageId: isPage ? entityId : null, sceneId: isPage ? null : entityId, score, snippet, source, rerankScore, learning };
}

module.exports = { occKey, toOcc, ALL_PASSAGES, bestPerEntity, withSummaryScope, splitSummaries, orderWithSummaries };
