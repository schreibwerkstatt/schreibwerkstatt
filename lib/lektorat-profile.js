'use strict';
// Lektorat-Kennzahlen eines Kontos fuer «Meine Statistik» (docs/my-stats.md
// «Lektorat-Befund», «Haeufigste Fehlertypen»). Pure Funktion ueber
// page_checks-Zeilen; was offen und angenommen ist, entscheidet allein
// lib/lektorat-findings.js#pageFindings.

const { pageFindings, parseFindings, compareChecks } = require('./lektorat-findings');

const TREND_EPS = 0.2; // Fundstellen je Abschnitt

// Laeufe ohne gespeicherte Befundliste kennen nur die Anzahl: alles gilt als offen.
function _counts(latest, appliedRows) {
  if (latest.errors_json == null) {
    const n = Number(latest.error_count) || 0;
    return { open: n, reported: n };
  }
  const f = pageFindings(latest, appliedRows);
  return { open: f.open.length, reported: f.all.length };
}

// Stand eines Abschnitts vor `cutoffIso`: nur damals schon gelaufene Pruefungen
// und damals schon gebuchte Annahmen.
function _asOf(checks, cutoffIso) {
  return checks.filter(c => c.checked_at < cutoffIso).map((c) => {
    const applied = parseFindings(c.applied_errors_json).filter(e => (e?.at || c.saved_at || c.checked_at) < cutoffIso);
    return { ...c, applied_errors_json: applied.length ? JSON.stringify(applied) : null };
  });
}

function _openOf(checks) {
  return _counts(checks[checks.length - 1], checks.filter(c => c.applied_errors_json));
}

const _tallyOriginals = (list) => {
  const m = new Map();
  for (const e of list) if (e?.original) m.set(e.original, (m.get(e.original) || 0) + 1);
  return m;
};

// Fehlertypen eines Abschnitts. Meldet ein spaeterer Lauf dieselbe Stelle erneut,
// zaehlt sie nur am Tag ihrer ersten Meldung. `decided`: der Lauf hat Uebernahmen
// (ohne kann der Autor die Liste auch nur geschlossen haben) oder die Stelle
// wurde in einem anderen Lauf uebernommen. `first` + `words`: nur die Erstpruefung
// — sie misst, wie fehlerhaft frischer Text ist; Folgelaeufe sehen korrigierten.
function _collectTypes(checks, dayOf, types, words) {
  const acceptedLeft = new Map();
  for (const f of pageFindings(null, checks.filter(c => c.applied_errors_json)).applied) {
    acceptedLeft.set(f.original, (acceptedLeft.get(f.original) || 0) + 1);
  }
  const seen = new Map(); // original → groesste Anzahl eines bisherigen Laufs
  checks.forEach((c, i) => {
    if (c.errors_json == null) return;
    const date = dayOf(c.checked_at);
    const hasApplied = parseFindings(c.applied_errors_json).length > 0;
    const known = new Map(seen);
    const list = parseFindings(c.errors_json).filter(e => e?.typ);
    for (const e of list) {
      const k = known.get(e.original) || 0;
      if (e.original && k > 0) { known.set(e.original, k - 1); continue; }
      const left = e.original ? acceptedLeft.get(e.original) || 0 : 0;
      if (left > 0) acceptedLeft.set(e.original, left - 1);
      const key = `${date} ${e.typ}`;
      let t = types.get(key);
      if (!t) { t = { date, typ: e.typ, found: 0, decided: 0, accepted: 0, first: 0 }; types.set(key, t); }
      t.found += 1;
      if (left > 0) t.accepted += 1;
      if (left > 0 || (hasApplied && e.original)) t.decided += 1;
      if (i === 0) t.first += 1;
    }
    for (const [o, n] of _tallyOriginals(list)) seen.set(o, Math.max(seen.get(o) || 0, n));
    if (i === 0) words.set(date, (words.get(date) || 0) + (Number(c.words) || 0));
  });
}

/** @param checks     page_checks-Zeilen { id, page_id, checked_at, saved_at,
 *                    error_count, errors_json, applied_errors_json, words }
 *  @param cutoffIso  Stichtag des Trends (UTC-Instant, exklusiv)
 *  @param dayOf      Zeitstempel → App-Tag
 *  @returns null ohne Pruefung, sonst { pagesChecked, open, reported, trend,
 *           trendPages, types: [{ date, typ, found, decided, accepted, first }],
 *           words: [{ date, words }] } */
function computeLektoratProfile(checks, opts) {
  const byPage = new Map();
  for (const c of checks || []) {
    if (c?.page_id == null) continue;
    if (!byPage.has(c.page_id)) byPage.set(c.page_id, []);
    byPage.get(c.page_id).push(c);
  }
  const acc = createLektoratProfile(opts);
  for (const list of byPage.values()) acc.addPage(list);
  return acc.result();
}

/** Dieselbe Rechnung Abschnitt fuer Abschnitt: `addPage(alle Laeufe eines
 *  Abschnitts)`, am Ende `result()`. So gibt der Aufrufer zwischen zwei
 *  Abschnitten den Event-Loop frei (db/profile-lektorat.js). */
function createLektoratProfile({ cutoffIso, dayOf }) {
  let pagesChecked = 0, open = 0, reported = 0, trendPages = 0, commonNow = 0, commonPast = 0;
  const types = new Map(), words = new Map();

  function addPage(list) {
    if (!list.length) return;
    pagesChecked += 1;
    list.sort(compareChecks);
    const now = _openOf(list);
    open += now.open;
    reported += now.reported;
    const past = _asOf(list, cutoffIso);
    if (past.length) {
      trendPages += 1;
      commonNow += now.open;
      commonPast += _openOf(past).open;
    }
    _collectTypes(list, dayOf, types, words);
  }

  function result() {
    if (!pagesChecked) return null;
    const d = trendPages ? (commonNow - commonPast) / trendPages : 0;
    return {
      pagesChecked, open, reported, trendPages,
      trend: d > TREND_EPS ? 1 : d < -TREND_EPS ? -1 : 0,
      types: [...types.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.typ < b.typ ? -1 : 1)),
      words: [...words].map(([date, n]) => ({ date, words: n })).sort((a, b) => (a.date < b.date ? -1 : 1)),
    };
  }

  return { addPage, result };
}

module.exports = { computeLektoratProfile, createLektoratProfile };
