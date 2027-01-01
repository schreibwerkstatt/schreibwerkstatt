'use strict';
// Trefferdeckel von search_passages: wie viele Treffer es gibt und wo sie liegen.
//
// Die Liste zeigt eine Auswahl (hit-spread.js). Ohne Gesamtzahl und Verteilung
// schloss das Modell aus dem Ausschnitt auf das Buch. Bei datierten Abschnitten
// steht die Verteilung je Jahr — innerhalb eines einzigen Jahrs je Monat; Häufungen
// sind dann mit `zeitraum` gezielt nachzusuchen. Sonst steht sie je Abschnitt mit
// page_id, für die gezielte Nachsuche dort.

const { datedPages, MAX_SEARCH_RESULTS } = require('./shared');

const MAX_SECTIONS_LISTED = 40;
const SECTION_NAME_CHARS = 60;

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

/** «Name (page_id): Anzahl; …» in Scan-Reihenfolge. Gezählt werden Wortanfänge;
 *  trifft das Muster nur im Wortinnern, alle Treffer. Pure. */
function sectionList(pages, counts) {
  const wordsOnly = [...counts.values()].some(c => c.n > c.inner);
  const rows = [...counts].sort((a, b) => a[0] - b[0])
    .map(([t, c]) => [pages[t], wordsOnly ? c.n - c.inner : c.n]).filter(([, n]) => n);
  const parts = rows.slice(0, MAX_SECTIONS_LISTED)
    .map(([p, n]) => `${String(p.page_name || '').slice(0, SECTION_NAME_CHARS)} (${p.page_id}): ${n}`);
  const more = rows.length - parts.length;
  return parts.join('; ') + (more > 0 ? `; … ${more} weitere Abschnitte` : '');
}

/** Gesamtzahl und Verteilung aller Treffer; `counts` = Treffer je Index in `pages`. */
function hitDistribution(ctx, pages, counts) {
  let total = 0, inner = 0;
  for (const c of counts.values()) { total += c.n; inner += c.inner; }
  const head = {
    total_matches: total,
    pages_with_matches: counts.size,
    ...(inner ? { inner_word_matches: inner } : {}),
  };
  if (pages.length < 2) return head;
  const dated = datedPages(ctx);
  if (!dated.length) return { ...head, matches_per_section: sectionList(pages, counts) };
  const byPage = new Map([...counts].map(([t, c]) => [pages[t].page_id, c.n]));
  const { unit, text } = bucketHits(byPage, new Map(dated.map(p => [p.page_id, p.ed])));
  return { ...head, [unit === 'monat' ? 'matches_per_month' : 'matches_per_year']: text };
}

/** Felder am Trefferdeckel: `capped`, Verteilung und Hinweis. Ohne `dist` (Zeitdeckel
 *  beim Zählen) ist unbekannt, was hinter der Liste liegt. */
function cappedFields(maxResults, dist) {
  const more = maxResults < MAX_SEARCH_RESULTS ? ` oder max_results erhöhen (max. ${MAX_SEARCH_RESULTS})` : '';
  if (!dist) {
    return {
      capped: true,
      hint: `Trefferdeckel (max_results=${maxResults}) erreicht — weitere Treffer möglich, die Abschnitte nach dem letzten Treffer sind UNGEPRÜFT. Für eine Aussage «kommt nicht vor» das Muster enger fassen, per chapter_id/page_id/zeitraum eingrenzen${more}.`,
    };
  }
  const inner = dist.inner_word_matches
    ? ` ${dist.inner_word_matches} davon liegen im Wortinnern («Ford» in «überfordert») und stehen hinten an.` : '';
  const where = dist.matches_per_section != null
    ? 'Die Verteilung je Abschnitt zeigt, wo es vorkommt: Aussagen wie «nur in …» darauf stützen und Abschnitte, auf die es ankommt, mit page_id gezielt nachsuchen'
    : dist.matches_per_year != null || dist.matches_per_month != null
      ? 'Die Verteilung zeigt, wo sie liegen: Häufungen und die Zeiträume, die hier fehlen, mit zeitraum gezielt nachsuchen, statt aus der Auswahl auf das Buch zu schliessen; für eine Phase über mehrere Einträge die Einträge der Häufung lesen'
      : 'Für die übrigen das Muster enger fassen';
  return {
    capped: true,
    ...dist,
    hint: `Gezeigt sind ${maxResults} von ${dist.total_matches} Treffern — eine Auswahl${dist.pages_with_matches > 1 ? ', über die Abschnitte verteilt' : ''}; durchsucht ist alles.${inner} ${where}${more}.`,
  };
}

module.exports = { bucketHits, sectionList, hitDistribution, cappedFields };
