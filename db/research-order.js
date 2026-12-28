'use strict';
// Manuelle Reihenfolge der Recherche-Spalten (`research_items.sort_order`,
// docs/recherche-board.md „Reihenfolge in der Spalte").
//
// Anders als beim Ideen-Board rechnet der SERVER die neue Reihenfolge: die
// Filter der Recherche greifen im SQL, der Browser kennt die ausgeblendeten
// Fundstuecke der Spalte also gar nicht. Er schickt nur, was die Spalte nach dem
// Drop zeigt.

const { db } = require('./connection');
const { esmSync } = require('../lib/esm-bridge');
const { setItemsStatus } = require('./research-items');

const { cellOrderAfterDrop } = esmSync('public/js/cards/board-column-sort.js');

// Anzeige-Reihenfolge einer Spalte in ihrer urspruenglichen Position —
// dieselbe Ordnung wie compareResearch('manual') in recherche/status.js.
const COLUMN_SQL = `SELECT id, pinned, sort_order FROM research_items
  WHERE book_id = ? AND status = ?
  ORDER BY pinned DESC, sort_order, created_at DESC, id DESC`;

/**
 * Ein Fundstueck an seine Drop-Stelle setzen, auf Wunsch zugleich in eine andere
 * Stufe. `visibleIds` = die Spalte nach dem Drop, wie sie zu sehen ist. Danach
 * traegt die ganze Spalte (auch Ausgeblendetes und Archiviertes) 1..n.
 * Angeheftete bleiben vorn. `updated_at` bewegt nur der Stufenwechsel.
 *
 * → null, wenn das Fundstueck nicht zum Buch gehoert, sonst die alten und neuen
 * Raenge der geaenderten Zeilen (fuer Anzeige und Undo).
 */
const moveInColumn = db.transaction((bookId, movedId, visibleIds, { status = null, userEmail = null } = {}) => {
  const moved = db.prepare('SELECT id, status, sort_order FROM research_items WHERE id = ? AND book_id = ?').get(movedId, bookId);
  if (!moved) return null;
  if (status && status !== moved.status) setItemsStatus([movedId], status, userEmail);
  const rows = db.prepare(COLUMN_SQL).all(bookId, status || moved.status);
  const byId = new Map(rows.map(r => [r.id, r]));
  const dropped = cellOrderAfterDrop(rows.map(r => r.id), visibleIds, movedId);
  const ids = [...dropped.filter(id => byId.get(id).pinned), ...dropped.filter(id => !byId.get(id).pinned)];
  const before = [];
  const after = [];
  ids.forEach((id, i) => {
    if (id !== movedId && byId.get(id).sort_order === i + 1) return;
    before.push({ id, sort_order: id === movedId ? moved.sort_order : byId.get(id).sort_order });
    after.push({ id, sort_order: i + 1 });
  });
  writeRanks(bookId, after);
  return { before, after };
});

function writeRanks(bookId, ranks) {
  const upd = db.prepare('UPDATE research_items SET sort_order = ? WHERE id = ? AND book_id = ?');
  for (const r of ranks) upd.run(r.sort_order, r.id, bookId);
}

/** Raenge genau setzen (Undo/Redo). Fremde und inzwischen geloeschte IDs fallen
 *  still weg, wie in routes/research-bulk.js — ein Undo soll nicht an einem
 *  Fundstueck scheitern, das jemand anders entfernt hat. */
const setItemRanks = db.transaction((bookId, ranks) => writeRanks(bookId, ranks));

module.exports = { moveInColumn, setItemRanks };
