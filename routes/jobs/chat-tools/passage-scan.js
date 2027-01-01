'use strict';
// Trefferliste von search_passages: wörtlich oder als Muster, mit Deckel und
// Zeitdeckel. Gibt es mehr Treffer als gezeigt werden, zählt der Worker alle und
// hit-spread.js wählt die gezeigten über das ganze Buch aus.

const { htmlToPlainText } = require('../../../lib/html-text');
const { mapPaced } = require('../../../lib/yield-loop');
const { regexScan } = require('./regex-scan');
const { literalScan } = require('./literal-scan');
const { spreadHits } = require('./hit-spread');

/** Klartexte aller Abschnitte, in Scheiben — es kann das ganze Buch sein. */
const pageTexts = (pages) => mapPaced(pages, p => htmlToPlainText(p.body_html || ''));

const _total = (counts) => { let n = 0; for (const c of counts.values()) n += c.n; return n; };

/** @param {{ pattern, isRegex, source, pages, maxResults, signal }} opts
 *    source = Regex-Quelltext (auch der wörtlichen Suche), pages in Scan-Reihenfolge
 *  @returns {Promise<{ hits: Array<{ page, text, index, len }>, capped: boolean,
 *    counts: Map<number, { n, inner }>|null, timeout: 'regex'|'literal'|null }>}
 *    counts: Treffer je Index in `pages`, nur bei vollständigem Lauf am Deckel. */
async function scanPassages({ pattern, isRegex, source, pages, maxResults, signal }) {
  const scanAll = async () => {
    const texts = await pageTexts(pages);
    const scan = await regexScan(source, texts, maxResults, signal);
    const capped = _total(scan.counts) > maxResults;
    const chosen = spreadHits(scan.hits, maxResults, { ranked: !isRegex });
    return {
      hits: chosen.map(h => ({ page: pages[h.t], text: texts[h.t], index: h.index, len: h.len })),
      capped, counts: capped && !scan.timeout ? scan.counts : null, timeout: scan.timeout,
    };
  };
  if (isRegex) {
    const all = await scanAll();
    return { ...all, timeout: all.timeout ? 'regex' : null };
  }
  // Einer mehr als gezeigt wird: so ist «genau max_results» kein Deckel.
  const literal = await literalScan(pattern, pages, maxResults + 1, signal);
  const hits = literal.hits.map(({ page, text, m }) => ({ page, text, index: m.index, len: m.length }));
  if (hits.length <= maxResults) return { hits, capped: false, counts: null, timeout: literal.timeout ? 'literal' : null };
  const all = await scanAll();
  // Zeitdeckel, oder Treffer über Inline-Tag-Grenzen, die nur die wörtliche Suche kennt.
  if (!all.counts) return { hits: hits.slice(0, maxResults), capped: true, counts: null, timeout: null };
  return { ...all, timeout: null };
}

module.exports = { scanPassages, pageTexts };
