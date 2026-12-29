'use strict';
// Fortschritt eines Abschnitts seit dem vorherigen Lektorat — deterministischer
// Vergleich zweier Läufe, keine KI. Beantwortet „was habe ich seither behoben,
// was ist geblieben, was ist neu" (Abschnitts-Lektorat, docs/lektorat.md).
//
//   fixed       → Befunde des Vorlaufs, deren `original` nicht mehr so oft im
//                 Text steht. Nur der Text entscheidet, nicht das Modell: je
//                 Stelle gelten so viele Vorlauf-Befunde als noch da, wie sie im
//                 Text vorkommt (abzüglich der als `remaining` gepaarten), der
//                 Rest ist umgeschrieben (`viaApply` = davon per Übernahme aus dem
//                 Vorlauf eingearbeitet, je Übernahme eine Stelle).
//   remaining   → Befunde des aktuellen Laufs, die schon der Vorlauf meldete
//   added       → Befunde des aktuellen Laufs ohne Gegenstück im Vorlauf
//   notReported → Befunde des Vorlaufs, deren Stelle unverändert dasteht, die der
//                 aktuelle Lauf aber nicht mehr meldet — Modell-Streuung oder
//                 geänderter Kontext, ausdrücklich KEINE Verbesserung
//
// Abgleich per `original` als Multimenge in der Normalform `norm` — der Job
// reicht die der Fundstellen-Suche herein (public/js/utils/text-match.js#
// normalizeMatchText: Whitespace kollabiert, Anführungszeichen gefaltet), damit
// eine Stelle, die das Modell mit anderen Anführungszeichen zitiert, nicht als
// „behoben" zählt, solange das Frontend sie im Text findet (Default: nur
// Whitespace). Ein Befund des Vorlaufs deckt genau einen gleichlautenden des
// aktuellen Laufs. Befunde
// ohne `original` lassen sich nicht abgleichen: im aktuellen Lauf zählen sie als
// neu, im Vorlauf werden sie übergangen.

const { parseFindings } = require('./lektorat-findings');

const _wsNorm = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** @param prev   Vorlauf: { checked_at, errors_json, applied_errors_json? } oder null
 *  @param fehler Befunde des aktuellen Laufs
 *  @param text   geprüfter Abschnittstext
 *  @param norm   Normalform für `original` und Text (Default: Whitespace)
 *  @returns null ohne Vorlauf, sonst { prevCheckedAt, prevCount, count, fixed,
 *           viaApply, remaining, added, notReported, byType, fixedItems } */
// Nicht überlappende Vorkommen von `needle` in `hay` (beide schon normalisiert).
function _countOccurrences(hay, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) n++;
  return n;
}

// Ändert die Korrektur nur Zeichen, die `norm` faltet («Olten - Aarau» → «Olten –
// Aarau»), steht das gefaltete `original` immer noch im Text. Behoben ist die Stelle,
// wenn dort wörtlich die Korrektur steht und das Original nirgends mehr.
function _signOnlyFixed(e, norm, hayWs) {
  const o = _wsNorm(e.original), k = _wsNorm(e.korrektur);
  if (!o || !k || o === k || norm(o) !== norm(k)) return false;
  return hayWs.includes(k) && !hayWs.includes(o);
}

function lektoratProgress(prev, fehler, text, norm = _wsNorm) {
  if (!prev) return null;
  const _norm = (s) => norm(String(s || ''));
  const before = parseFindings(prev.errors_json);
  const now = Array.isArray(fehler) ? fehler : [];
  const hay = _norm(text);
  const hayWs = _wsNorm(text);
  // Übernahmen als Multimenge: eine Übernahme erklärt genau eine behobene Stelle.
  const applied = new Map();
  for (const e of parseFindings(prev.applied_errors_json)) {
    const k = _norm(e?.original);
    if (k) applied.set(k, (applied.get(k) || 0) + 1);
  }

  // Noch nicht verbrauchte Vorlauf-Befunde je normalisiertem `original`.
  const pool = new Map();
  for (const e of before) {
    const k = _norm(e?.original);
    if (!k) continue;
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(e);
  }

  let remaining = 0, added = 0;
  const remainingByKey = new Map();
  for (const e of now) {
    const k = _norm(e?.original);
    const left = k ? pool.get(k) : null;
    if (left?.length) { left.shift(); remaining++; remainingByKey.set(k, (remainingByKey.get(k) || 0) + 1); } else added++;
  }

  // Behoben entscheidet der Text — als Multimenge: so viele Vorlauf-Befunde je
  // Stelle gelten als noch da, wie die Stelle im Text steht, abzüglich der schon
  // als `remaining` gepaarten. Der Rest ist behoben.
  let notReported = 0, viaApply = 0;
  const fixedItems = [];
  for (const [k, left] of pool) {
    if (!left.length) continue;
    const paired = remainingByKey.get(k) || 0;
    let stillThere = Math.max(0, _countOccurrences(hay, k) - paired);
    let byApply = applied.get(k) || 0;
    for (const e of left) {
      if (_signOnlyFixed(e, _norm, hayWs)) {
        if (byApply > 0) { byApply--; viaApply++; }
        fixedItems.push({ typ: e.typ || null, original: e.original, korrektur: e.korrektur });
        continue;
      }
      if (stillThere > 0) { stillThere--; notReported++; continue; }
      if (byApply > 0) { byApply--; viaApply++; }
      fixedItems.push({ typ: e.typ || null, original: e.original, korrektur: e.korrektur || null });
    }
  }

  // Veränderung je Fehlertyp über alle Befunde beider Läufe; nur Typen mit Delta.
  const counts = new Map();
  const bump = (typ, d) => counts.set(typ, (counts.get(typ) || 0) + d);
  for (const e of before) if (e?.typ) bump(e.typ, -1);
  for (const e of now) if (e?.typ) bump(e.typ, +1);
  const byType = [...counts]
    .filter(([, d]) => d !== 0)
    .map(([typ, delta]) => ({ typ, delta }))
    .sort((a, b) => a.delta - b.delta || a.typ.localeCompare(b.typ));

  return {
    prevCheckedAt: prev.checked_at || null,
    prevCount: before.length,
    count: now.length,
    fixed: fixedItems.length, viaApply, remaining, added, notReported,
    byType, fixedItems,
  };
}

// Stellen, die der Autor in einem früheren Lauf bewusst stehen liess: aus jenem
// Lauf wurde übernommen (`applied_errors_json` nicht leer), dieser Befund aber
// nicht, und seine Stelle steht unverändert im Text. Meldet der aktuelle Lauf
// dieselbe Stelle wieder — mit welchem Typ auch immer —, trägt der Befund
// `abgelehnt: true`; das Frontend zeigt daran «früher abgelehnt» (nur an weichen
// und redaktionellen Befunden, editor/lektorat.js#findingRejectedBefore). Läufe
// ohne Übernahme sind nicht entschieden (der Autor kann die Liste nur geschlossen
// haben) und zählen nicht. Transient — steht nur im Job-Ergebnis, nicht in
// `page_checks.errors_json`.
// Why alle Läufe und typ-unabhängig: auf Prod liess der Autor so erfasste weiche
// Stellen zu 76 % erneut stehen (alle weichen Befunde: 62 %); der Abgleich nur mit
// dem Vorlauf und gleichem Typ erfasste knapp halb so viele Stellen (360 statt 675)
// bei kaum höherer Treffsicherheit (79 %). Überlappende statt gleicher Stellen
// verwässern das Signal. Begründung und Abfrage: docs/lektorat.md.
/** @param prevRuns frühere Läufe derselben Seite: [{ errors_json, applied_errors_json }]
 *                  (ein einzelnes Objekt wird wie eine Liste mit einem Lauf behandelt) */
function markPreviouslyRejected(prevRuns, fehler, text, norm = _wsNorm) {
  if (!Array.isArray(fehler)) return fehler;
  const runs = Array.isArray(prevRuns) ? prevRuns : (prevRuns ? [prevRuns] : []);
  const _norm = (s) => norm(String(s || ''));
  const hay = _norm(text);
  const rejected = new Set();
  for (const run of runs) {
    const applied = parseFindings(run?.applied_errors_json);
    if (!applied.length) continue;
    // Multimenge: je Stelle deckt eine Übernahme genau einen Befund; was
    // darüber hinaus gemeldet war und im Text steht, liess der Autor stehen.
    const appliedLeft = new Map();
    for (const e of applied) {
      const k = _norm(e?.original);
      if (k) appliedLeft.set(k, (appliedLeft.get(k) || 0) + 1);
    }
    for (const e of parseFindings(run.errors_json)) {
      const k = _norm(e?.original);
      if (!k) continue;
      // Ohne Änderungsvorschlag gab es nichts zu übernehmen, also nichts abzulehnen.
      if (!e.korrektur || e.korrektur === e.original) continue;
      const n = appliedLeft.get(k) || 0;
      if (n > 0) { appliedLeft.set(k, n - 1); continue; }
      if (hay.includes(k)) rejected.add(k);
    }
  }
  if (!rejected.size) return fehler;
  return fehler.map(f => (f?.original && rejected.has(_norm(f.original)) ? { ...f, abgelehnt: true } : f));
}

module.exports = { lektoratProgress, markPreviouslyRejected };
