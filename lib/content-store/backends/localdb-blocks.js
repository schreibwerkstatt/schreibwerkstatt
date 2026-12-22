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

// Block-IDs im Page-HTML (Attribut-Form, die ensureBlockIds schreibt).
const BID_RE = /\sdata-bid="([^"]*)"/g;

/** Set der data-bid-Werte im HTML. */
function blockIdsOf(html) {
  const out = new Set();
  for (const m of String(html || '').matchAll(BID_RE)) out.add(m[1]);
  return out;
}

/** HTML ohne die data-bid-Attribute aus `bids` (Set); der Chokepoint
 *  (ensureBlockIds) vergibt den betroffenen Bloecken beim Speichern frische. */
function dropBlockIds(html, bids) {
  if (!bids?.size) return html;
  return String(html).replace(BID_RE, (full, bid) => (bids.has(bid) ? '' : full));
}

const _foreignBidsStmt = db.prepare(`
  SELECT DISTINCT j.value AS bid
    FROM pages p
    JOIN json_each(?) j ON instr(p.body_html, 'data-bid="' || j.value || '"') > 0
   WHERE p.book_id = ? AND p.page_id <> ?
`);

/** HTML fuer `pageId` ohne die Block-IDs, die ein anderer Abschnitt des Buchs
 *  traegt. Fuer einen Write, der altes HTML zurueckholt (Revision-Restore):
 *  nach einem Teilen oder Zusammenfuehren liegen Bloecke daraus inzwischen in
 *  einem anderen Abschnitt — mit derselben ID stuenden zwei Abschnitte unter
 *  einem Anker, und findPagesByBlockIds naehme den ersten. */
function dropForeignBlockIds(bookId, pageId, html) {
  const bids = blockIdsOf(html);
  if (!bids.size) return html;
  const foreign = new Set(_foreignBidsStmt.all(JSON.stringify([...bids]), bookId, pageId).map(r => r.bid));
  return dropBlockIds(html, foreign);
}

// Abschnitte eines Buchs, deren HTML einen Marker `data-src="<id>"` (Quellen-
// angabe, public/js/sources/cite-html.js#CITE_ATTR_SRC) fuer eine der Ids traegt.
// Wie oben: der Vergleich bleibt in SQLite, kein Seiten-Load pro Abschnitt.
const _pagesBySrcStmt = db.prepare(`
  SELECT DISTINCT p.page_id
    FROM pages p
    JOIN json_each(?) j ON instr(p.body_html, 'data-src="' || j.value || '"') > 0
   WHERE p.book_id = ?
`);

/** page_ids des Buchs mit einem Quellen-Marker fuer eine der `sourceIds`. */
function findPagesBySourceMarker(bookId, sourceIds) {
  const list = [...new Set((sourceIds || []).map(v => String(parseInt(v, 10))).filter(v => v !== 'NaN'))];
  if (!list.length) return [];
  return _pagesBySrcStmt.all(JSON.stringify(list), bookId).map(r => r.page_id);
}

module.exports = { findPagesByBlockIds, findPagesBySourceMarker, blockIdsOf, dropBlockIds, dropForeignBlockIds };
