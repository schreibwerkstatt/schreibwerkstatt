'use strict';
// Block-ID-Lookups fuer das localdb-Backend. Ausgelagert, damit localdb.js
// unter dem LOC-Cap bleibt.

const { db } = require('../../../db/connection');
const { createPacer } = require('../../yield-loop');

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

const _pageIdsStmt = db.prepare(`
  SELECT page_id FROM pages WHERE book_id = ?
   ORDER BY COALESCE(position, 0), page_name COLLATE NOCASE
`).pluck();
const _htmlStmt = db.prepare('SELECT body_html FROM pages WHERE page_id = ?').pluck();

// Jede Seite des Buchs einmal lesen und ihre Block-IDs mit `visit(pageId, bid)`
// melden; `visit` liefert true, sobald nichts mehr gesucht wird. Ein Durchlauf
// je Seite, egal wie viele IDs gesucht sind (eine SQL-Suche je ID und Seite
// waechst mit dem Produkt), und dazwischen kommt der Event-Loop dran.
async function _scanBids(bookId, visit, { skipPageId = null } = {}) {
  const pace = createPacer();
  for (const pageId of _pageIdsStmt.all(bookId)) {
    if (pageId === skipPageId) continue;
    await pace();
    for (const m of String(_htmlStmt.get(pageId) || '').matchAll(BID_RE)) {
      if (visit(pageId, m[1])) return;
    }
  }
}

/** { bid → page_id | null } fuer die gesuchten Block-IDs eines Buchs.
 *  Leserichtung wie listPages: die erste Seite gewinnt. */
async function findPagesByBlockIds(bookId, bids) {
  const open = new Set((bids || []).map(String));
  const out = {};
  for (const b of open) out[b] = null;
  if (!open.size) return out;
  await _scanBids(bookId, (pageId, bid) => {
    if (open.delete(bid)) out[bid] = pageId;
    return !open.size;
  });
  return out;
}

/** HTML fuer `pageId` ohne die Block-IDs, die ein anderer Abschnitt des Buchs
 *  traegt. Fuer einen Write, der altes HTML zurueckholt (Revision-Restore):
 *  nach einem Teilen oder Zusammenfuehren liegen Bloecke daraus inzwischen in
 *  einem anderen Abschnitt — mit derselben ID stuenden zwei Abschnitte unter
 *  einem Anker, und findPagesByBlockIds naehme den ersten. */
async function dropForeignBlockIds(bookId, pageId, html) {
  const bids = blockIdsOf(html);
  if (!bids.size) return html;
  const foreign = new Set();
  await _scanBids(bookId, (_id, bid) => {
    if (bids.has(bid)) foreign.add(bid);
    return foreign.size === bids.size;
  }, { skipPageId: pageId });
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
