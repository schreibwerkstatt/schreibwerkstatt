'use strict';
// Redundanzpaare brauchen Paar- statt Query/Passagen-Features. Ihre Identität
// ist A/B-stabil und unterscheidet zusätzlich verschiedene Vorkommen desselben
// Textes bzw. Namens. Gespeicherte Metadaten werden beim Lesen wiederverwendet,
// damit sich weder Features noch Paaridentität zwischen Scan und Feedback ändern.

const { decorateSemanticHits, restoreSemanticFeedback } = require('./runtime');
const { validMetadata } = require('./shared');

function _targetText(pair, kind, order) {
  const side = (id, text, publicId, chunkIx) => {
    let anchor;
    if (kind === 'page') {
      const pos = order?.get(Number(id))?.pos;
      // Buchposition bleibt über einen Import stabil; die ID ist der Fallback
      // für ad-hoc-Aufrufer ohne Buchreihenfolge.
      anchor = pos == null ? `id:${id}` : `pos:${pos}`;
    } else {
      anchor = publicId ? `fig:${publicId}` : `id:${id}`;
    }
    return `${text || ''}\u241e${anchor}\u241e${chunkIx ?? 0}`;
  };
  return [
    side(pair.a_id, kind === 'page' ? pair.a_text : pair.a_name, pair.a_fig_id, pair.a_ix),
    side(pair.b_id, kind === 'page' ? pair.b_text : pair.b_name, pair.b_fig_id, pair.b_ix),
  ].sort();
}

function decorateRedundancyPairs(pairs, { kind, bookId, userEmail, order = null, rank = true }) {
  const input = (pairs || []).map((pair, ix) => ({
    ...pair,
    kind,
    semScore: pair.score,
    text: _targetText(pair, kind, order),
    _ix: ix,
  }));
  const fresh = input.filter(p => !validMetadata(p.feedback) || p.feedback.task !== 'redundancy');
  const stored = input.filter(p => validMetadata(p.feedback) && p.feedback.task === 'redundancy');
  const decoratedFresh = decorateSemanticHits(fresh, {
    task: 'redundancy', userEmail, bookId, queryText: `redundancy:${kind}`, rank: false,
    extra: (pair, ix, all) => {
      const lengthRatio = kind === 'page'
        ? Math.min((pair.a_text || '').length, (pair.b_text || '').length)
          / Math.max(1, Math.max((pair.a_text || '').length, (pair.b_text || '').length))
        : 0;
      const pa = order?.get(Number(pair.a_id));
      const pb = order?.get(Number(pair.b_id));
      const distance = pa && pb ? Math.abs(pa.pos - pb.pos) : 0;
      const sameChapter = !!(pa && pb && pa.chapterId != null && pa.chapterId === pb.chapterId);
      return {
        pageDistance: kind === 'page' && pa && pb ? Math.min(1, distance / 20) : 0,
        sameChapter: sameChapter ? 1 : 0,
        chapterMatch: sameChapter ? 1 : 0,
        neighbor: kind === 'page' && sameChapter && distance === 1 ? 1 : 0,
        nameSimilarity: kind === 'figure' && pair.lexicalOverlap ? 1 : 0,
        lengthRatio,
        count: all.length > 1 ? Math.log1p(all.length) / Math.log(101) : 0,
      };
    },
  });
  const restored = restoreSemanticFeedback(stored, { task: 'redundancy', userEmail, bookId });
  const byIx = new Map([...decoratedFresh, ...restored].map(p => [p._ix, p]));
  let decorated = input.map(p => byIx.get(p._ix));
  if (rank && decorated.some(p => p.learningScore != null)) {
    decorated = decorated.sort((a, b) => (b.learningScore ?? -1) - (a.learningScore ?? -1)
      || ((b.feedback?.features?.baseScore || 0) - (a.feedback?.features?.baseScore || 0)));
  }
  return decorated.map(({ text, semScore, rerankScore, _ix, ...pair }) => pair);
}

module.exports = { decorateRedundancyPairs };
