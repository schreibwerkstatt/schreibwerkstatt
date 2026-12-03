'use strict';
// Block-ID-Lookups fuer das localdb-Backend. Ausgelagert, damit localdb.js
// unter dem LOC-Cap bleibt.

const { db } = require('../../../db/connection');

// Ein Durchlauf ueber die Seiten des Buchs: jede Seite wird einmal gelesen und
// in SQLite gegen alle gesuchten Block-IDs geprueft (instr), statt je ID das
// ganze Buch erneut zu scannen. Das HTML bleibt in SQLite — bei einem grossen
// Buch ist das der Unterschied zu hunderten Seiten-Loads pro Kommentar-Zaehlung.
// Leserichtung wie listPages: die erste Seite gewinnt.
const _pagesByBidsStmt = db.prepare(`
  SELECT j.value AS bid, p.page_id
    FROM pages p
    JOIN json_each(?) j ON instr(p.body_html, 'data-bid="' || j.value || '"') > 0
   WHERE p.book_id = ?
   ORDER BY COALESCE(p.position, 0), p.page_name COLLATE NOCASE
`);

/** { bid → page_id | null } fuer die gesuchten Block-IDs eines Buchs. */
function findPagesByBlockIds(bookId, bids) {
  const out = {};
  const list = [...new Set((bids || []).map(String))];
  for (const b of list) out[b] = null;
  if (!list.length) return out;
  for (const r of _pagesByBidsStmt.all(JSON.stringify(list), bookId)) {
    if (out[r.bid] == null) out[r.bid] = r.page_id;
  }
  return out;
}

module.exports = { findPagesByBlockIds };
