'use strict';
// Kennzahlen der Retrieval-Eval — pur, ohne DB (unit-getestet).
//
// Ein Fall gilt als gefunden, sobald ein Treffer auf einen der erwarteten
// Abschnitte zeigt. Gezählt wird der Rang in der Trefferliste, wie das Modell sie
// sieht: Figuren-, Orts- oder Szenen-Treffer belegen Plätze, auch wenn sie keinem
// Abschnitt zugeordnet sind — sonst sähe eine Variante mit mehr Kinds besser aus,
// als der Chat sie erlebt.

const KS = [1, 3, 5, 10, 20];

// Abschnitt eines Treffers: `page` und `summary` tragen die page_id als
// Entitäts-ID; alle anderen Kinds hängen an keinem Abschnitt.
function hitPageId(hit) {
  if (!hit) return null;
  return hit.kind === 'page' || hit.kind === 'summary' ? hit.entity_id : null;
}

// Rang (1-basiert) des ersten Treffers auf einen erwarteten Abschnitt, sonst null.
function firstRelevantRank(hits, expectedPageIds) {
  const want = new Set((expectedPageIds || []).map(Number));
  for (let i = 0; i < (hits || []).length; i++) {
    const pid = hitPageId(hits[i]);
    if (pid != null && want.has(Number(pid))) return i + 1;
  }
  return null;
}

// Anteil der erwarteten Abschnitte, die unter den ersten k Treffern vorkommen.
function recallAt(hits, expectedPageIds, k) {
  const want = new Set((expectedPageIds || []).map(Number));
  if (!want.size) return 0;
  const seen = new Set();
  for (const h of (hits || []).slice(0, k)) {
    const pid = hitPageId(h);
    if (pid != null && want.has(Number(pid))) seen.add(Number(pid));
  }
  return seen.size / want.size;
}

// Zusammenfassung über alle Fälle: hit@k (Anteil der Fälle mit Treffer unter den
// ersten k) und MRR (Mittel von 1/Rang, 0 ohne Treffer).
function summarize(ranks) {
  const n = ranks.length;
  const out = { n };
  for (const k of KS) out[`hit@${k}`] = n ? ranks.filter(r => r != null && r <= k).length / n : 0;
  out.mrr = n ? ranks.reduce((s, r) => s + (r ? 1 / r : 0), 0) / n : 0;
  out.missed = ranks.filter(r => r == null).length;
  return out;
}

module.exports = { KS, hitPageId, firstRelevantRank, recallAt, summarize };
