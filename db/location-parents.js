'use strict';
// Ort-Hierarchie aus der Komplettanalyse (docs/schauplaetze.md#hierarchie).
//
// Die Analyse liefert je Ort den direkt umgebenden Ort (`teil_von`). Gespeichert wird er
// zweifach: als letzter Analysewert in `ki_parent_id` (immer — Quelle für «Analyse-Werte
// übernehmen») und als `parent_id`, solange der Autor die Hierarchie dieses Orts nicht
// selbst entschieden hat (`manual_fields` enthält dann «parent», auch für «kein Elternort»).
//
// Läuft NACH saveOrteToDb: die Lauf-Handles (`ort_N`) stehen dann als loc_id in der Tabelle.

const { db } = require('./connection');
require('./migrations');
const { manualFieldSet } = require('./location-fields');

/**
 * `pairs`: [{ locId, parentLocId }] für jeden Ort des Laufs (parentLocId null = kein
 * Elternort). Orte ausserhalb des Laufs (vom Autor angelegt, verwaist) bleiben unberührt.
 * Eine Kante, die einen Kreis schlösse, wird nicht gesetzt (der Ort bleibt ohne Elternort);
 * ein Selbstbezug gilt als «kein Elternort».
 * Gibt `{ gesetzt, entfernt, geschuetzt, kreis }` zurück.
 */
function applyAnalysisParents(bookId, userEmail, pairs) {
  const stats = { gesetzt: 0, entfernt: 0, geschuetzt: 0, kreis: 0 };
  if (!Array.isArray(pairs) || !pairs.length) return stats;
  const rows = db.prepare(
    `SELECT id, loc_id, parent_id, manual_fields, manually_edited
       FROM locations WHERE book_id = ? AND user_email IS ?`
  ).all(bookId, userEmail || null);
  const byLoc = new Map(rows.map(r => [r.loc_id, r]));
  const parentOf = new Map(rows.map(r => [r.id, r.parent_id]));
  const createsCycle = (childId, parentId) => {
    const seen = new Set();
    for (let cur = parentId; cur != null; cur = parentOf.get(cur)) {
      if (cur === childId) return true;
      if (seen.has(cur)) return true;
      seen.add(cur);
    }
    return false;
  };
  const setKi = db.prepare('UPDATE locations SET ki_parent_id = ? WHERE id = ?');
  const setParent = db.prepare('UPDATE locations SET parent_id = ? WHERE id = ?');

  // Zuerst alle Analyse-eigenen Kanten lösen: sonst blockierte eine alte Kante, die dieser
  // Lauf selbst umhängt, die neue als vermeintlichen Kreis.
  const plan = [];
  for (const { locId, parentLocId } of pairs) {
    const row = byLoc.get(locId);
    if (!row) continue;
    const parent = parentLocId != null ? byLoc.get(parentLocId) : null;
    const kiParent = parent && parent.id !== row.id ? parent.id : null;
    const own = !manualFieldSet(row).has('parent');
    plan.push({ row, kiParent, own });
    if (own) parentOf.set(row.id, null);
  }

  db.transaction(() => {
    for (const { row, kiParent, own } of plan) {
      setKi.run(kiParent, row.id);
      if (!own) { stats.geschuetzt++; continue; }
      let next = kiParent;
      if (next != null && createsCycle(row.id, next)) { stats.kreis++; next = null; }
      parentOf.set(row.id, next);
      if (next !== row.parent_id) {
        setParent.run(next, row.id);
        if (next != null) stats.gesetzt++; else stats.entfernt++;
      } else if (next != null) {
        stats.gesetzt++;
      }
    }
  })();
  return stats;
}

module.exports = { applyAnalysisParents };
