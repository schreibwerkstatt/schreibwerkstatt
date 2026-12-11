'use strict';
// Lektorat-Qualitaet fuers Admin-Usage (Tab «Funktionen»): je Monat,
// Lektoratsmodell und Person, wie viele Befunde der entschiedenen Laeufe uebernommen
// wurden bzw. stehen blieben — getrennt nach Befund-Typ. Die Einteilung
// hart/weich/redaktionell macht das Frontend (page-view.js#findingKind), damit
// sie an einem Ort bleibt.
//
// Why: die Ablehnungsquote der weichen Befunde zeigt, wie gut die
// Lektorat-Prompts mit dem aktuellen Modell treffen; ein Modell- oder
// Prompt-Wechsel verschiebt sie deutlich (Prod: Sonnet 4.6 ~60–80 % stehen
// gelassen, Opus 5.5 6–30 %). Steigt sie wieder, lohnt erneut ein Blick auf
// lernende Filter.
//
// Je Person, weil die Quoten weit auseinanderliegen (Prod: Show-vs-Tell 90 %
// gegenueber 54 % stehen gelassen) — in der Summe waere nicht zu sehen, ob eine
// Quote faellt, weil das Modell besser trifft oder weil gerade jemand anderes
// lektoriert. Kein Buch: das deckt sich bei wenigen Personen fast immer mit der
// Person. Geloeschte Konten (user_email NULL) bilden eine eigene Zeile.
//
// Nur Zaehler — keine Befundtexte (Privacy-Boundary des Admin-Usage).
// Was als uebernommen zaehlt: lib/lektorat-findings.js#runDecisions.

const { db } = require('./connection');
const { runDecisions } = require('../lib/lektorat-findings');
const { localIsoDate } = require('../lib/local-date');

const _stmtChecks = db.prepare(`
  SELECT checked_at, model, user_email, errors_json, applied_errors_json
    FROM page_checks
   WHERE checked_at >= ? AND checked_at < ?
     AND applied_errors_json IS NOT NULL AND applied_errors_json != '[]'
`);

/** Reine Aggregation (testbar ohne DB).
 *  @returns {Array<{ month: string, model: string, user: string|null, runs: number,
 *                    types: Array<{ typ: string, findings: number, accepted: number }> }>}
 *           neuester Monat zuerst, innerhalb nach Modell, dann Person (ohne Person zuletzt) */
function aggregateLektoratQuality(checks, { excludedEmails = new Set(), tz } = {}) {
  const groups = new Map();
  for (const c of checks) {
    if (c.user_email && excludedEmails.has(c.user_email)) continue;
    const decisions = runDecisions(c);
    if (!decisions) continue;
    const month = localIsoDate(new Date(c.checked_at), tz).slice(0, 7);
    const model = c.model || '';
    const user = c.user_email || null;
    const key = `${month}\u0000${model}\u0000${user ?? ''}`;
    let g = groups.get(key);
    if (!g) { g = { month, model, user, runs: 0, types: new Map() }; groups.set(key, g); }
    g.runs++;
    for (const d of decisions) {
      let t = g.types.get(d.typ);
      if (!t) { t = { typ: d.typ, findings: 0, accepted: 0 }; g.types.set(d.typ, t); }
      t.findings++;
      if (d.accepted) t.accepted++;
    }
  }
  return [...groups.values()]
    .map(g => ({ month: g.month, model: g.model, user: g.user, runs: g.runs, types: [...g.types.values()] }))
    .sort((a, b) => b.month.localeCompare(a.month) || a.model.localeCompare(b.model)
      || (a.user === null) - (b.user === null) || String(a.user).localeCompare(String(b.user)));
}

function lektoratQualityStats({ fromIso, toIso, excludedEmails = new Set() }) {
  return aggregateLektoratQuality(_stmtChecks.all(fromIso, toIso), { excludedEmails });
}

module.exports = { aggregateLektoratQuality, lektoratQualityStats };
