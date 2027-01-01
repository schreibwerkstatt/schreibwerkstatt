'use strict';
// Trefferdeckel von search_passages: was dahinter liegt.
//
// Am Deckel bricht der Scan ab — die Liste zeigt die ersten Treffer in Scan-
// Reihenfolge, nicht, wo die übrigen liegen. In einem Tagebuch mit Tausenden
// Einträgen füllte so ein mehrdeutiges Wort aus einem Jahrgang («nüchtern» =
// sachlich in alten Blogtexten) den ganzen Deckel, und das Modell schloss aus
// dem Ausschnitt auf das Buch. Bei datierten Abschnitten zählt der Handler darum
// alle Treffer (ohne Snippets, im selben Worker mit Zeitdeckel wie die Regex-Suche)
// und meldet die Verteilung je Jahr — innerhalb eines einzigen Jahrs je Monat.
// Häufungen sind dann mit `zeitraum` gezielt nachzusuchen; eine Phase, die sich
// über Wochen zieht, zeigt sich genau als solche Häufung.

const { htmlToPlainText } = require('../../../lib/html-text');
const { mapPaced } = require('../../../lib/yield-loop');
const { regexCount } = require('./regex-scan');
const { datedPages, MAX_SEARCH_RESULTS } = require('./shared');

/** Treffer je Abschnitt + Datierung → Verteilungstext. Pure, unit-getestet.
 *  @param {Map<number, number>} countsByPage  page_id → Trefferzahl
 *  @param {Map<number, {year:number, monthKey:string|null}>} edByPage
 *  @returns {{ unit: 'jahr'|'monat', text: string }} */
function bucketHits(countsByPage, edByPage) {
  const dated = [];
  let undated = 0;
  for (const [pageId, n] of countsByPage) {
    const ed = edByPage.get(pageId);
    if (ed) dated.push([ed, n]); else undated += n;
  }
  const byMonth = new Set(dated.map(([ed]) => ed.year)).size === 1;
  const buckets = new Map();
  for (const [ed, n] of dated) {
    const key = byMonth ? (ed.monthKey || String(ed.year)) : String(ed.year);
    buckets.set(key, (buckets.get(key) || 0) + n);
  }
  const parts = [...buckets.keys()].sort().map(k => `${k}: ${buckets.get(k)}`);
  if (undated) parts.push(`ohne Datum: ${undated}`);
  return { unit: byMonth ? 'monat' : 'jahr', text: parts.join(', ') };
}

/** Klartexte aller Abschnitte, in Scheiben — es kann das ganze Buch sein. */
const pageTexts = (pages) => mapPaced(pages, p => htmlToPlainText(p.body_html || ''));

/** Verteilung aller Treffer über die durchsuchten Abschnitte — nur in Büchern
 *  mit datierten Abschnitten; `null` sonst oder am Zeitdeckel (dann fehlte ein
 *  Teil, und eine lückenhafte Verteilung wäre ein falscher Befund).
 *  `texts` (optional) = schon berechnete Klartexte, parallel zu `pages`. */
async function hitDistribution(ctx, source, pages, texts = null) {
  const dated = datedPages(ctx);
  if (!dated.length || !pages.length) return null;
  const all = texts || await pageTexts(pages);
  const { counts, timeout } = await regexCount(source, all, ctx.jobSignal);
  if (timeout) return null;
  const byPage = new Map();
  let total = 0;
  for (const [t, n] of counts) { byPage.set(pages[t].page_id, n); total += n; }
  const { unit, text } = bucketHits(byPage, new Map(dated.map(p => [p.page_id, p.ed])));
  return {
    total_matches: total,
    pages_with_matches: byPage.size,
    [unit === 'monat' ? 'matches_per_month' : 'matches_per_year']: text,
  };
}

/** Felder am Trefferdeckel: `capped`, Verteilung (falls erhoben) und Hinweis. */
function cappedFields(maxResults, dist) {
  const more = maxResults < MAX_SEARCH_RESULTS ? ` oder max_results erhöhen (max. ${MAX_SEARCH_RESULTS})` : '';
  const where = dist
    ? ` Insgesamt ${dist.total_matches} Treffer in ${dist.pages_with_matches} Abschnitten — die Verteilung zeigt, wo sie liegen: Häufungen und die Zeiträume, die hier fehlen, mit zeitraum gezielt nachsuchen, statt aus den ersten Treffern auf das Buch zu schliessen; für eine Phase über mehrere Einträge die Einträge der Häufung lesen.`
    : '';
  return {
    capped: true,
    ...(dist || {}),
    hint: `Trefferdeckel (max_results=${maxResults}) erreicht — weitere Treffer möglich, die Abschnitte nach dem letzten Treffer sind UNGEPRÜFT. Für eine Aussage «kommt nicht vor» das Muster enger fassen, per chapter_id/page_id/zeitraum eingrenzen${more}.${where}`,
  };
}

module.exports = { bucketHits, hitDistribution, pageTexts, cappedFields };
