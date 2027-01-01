'use strict';
// Auswahl der gezeigten Treffer, wenn es mehr gibt als max_results: reihum je
// Abschnitt einer, dann je ein zweiter … — ganze Wörter vor Wortteilen. Die ersten
// N in Scan-Reihenfolge zeigten nur den Anfang des Buchs, und «Urs» füllte die
// Liste mit «Vorkurs»: das Modell schloss aus dem Ausschnitt auf das ganze Buch.

/** `n` Einträge gleichmässig über `list`, erster und letzter dabei. */
function _evenly(list, n) {
  if (n >= list.length) return list;
  if (n === 1) return [list[0]];
  return Array.from({ length: n }, (_, i) => list[Math.round(i * (list.length - 1) / (n - 1))]);
}

/** @param {Array<{t:number, index:number, tier:number}>} hits  t = Abschnitt, tier 0 = bester Rang
 *  @param {{ ranked?: boolean }} opts  ranked: die Abschnitte stehen nach Relevanz, bei
 *    mehr Abschnitten als Plätzen zählen die vordersten; sonst gleichmässig übers Buch.
 *  @returns die höchstens `max` Treffer, nach Abschnitt und Stelle sortiert. Pure. */
function spreadHits(hits, max, { ranked = false } = {}) {
  const tiers = new Map();
  for (const h of hits) {
    if (!tiers.has(h.tier)) tiers.set(h.tier, new Map());
    const byText = tiers.get(h.tier);
    if (!byText.has(h.t)) byText.set(h.t, []);
    byText.get(h.t).push(h);
  }
  const out = [];
  for (const tier of [...tiers.keys()].sort((a, b) => a - b)) {
    const groups = [...tiers.get(tier).values()];
    for (let depth = 0; out.length < max; depth++) {
      const round = groups.filter(g => g.length > depth).map(g => g[depth]);
      if (!round.length) break;
      const free = max - out.length;
      out.push(...(ranked ? round.slice(0, free) : _evenly(round, free)));
    }
  }
  return out.sort((a, b) => a.t - b.t || a.index - b.index);
}

module.exports = { spreadHits };
