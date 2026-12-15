'use strict';
// Lese-Abfragen der Treffer-Sortierung der Volltextsuche (lib/search/sort.js):
// Anlage-/Aenderungszeit je Treffer und Buchnamen. Eigenes Modul, weil die
// Sortierung Zeitstempel aus pages/chapters/books zur Lesezeit braucht und das
// nicht in den Handler gehoert (Root-CLAUDE.md, Content-Store-Facade).

const { db } = require('./connection');
const logger = require('../logger');

// Art → [Tabelle, PK, Anlage-Spalte | null]. Ohne Anlage-Spalte (Analyse-Daten,
// die der Komplettlauf neu schreibt) zaehlt die letzte Aenderung auch als Anlage.
const DATE_SOURCES = {
  page: ['pages', 'page_id', 'created_at'],
  chapter: ['chapters', 'chapter_id', 'created_at'],
  book: ['books', 'book_id', 'created_at'],
  figure: ['figures', 'id', null],
  location: ['locations', 'id', null],
  scene: ['figure_scenes', 'id', null],
  idea: ['ideen', 'id', 'created_at'],
  song: ['songs', 'id', null],
  research: ['research_items', 'id', 'created_at'],
  beat: ['plot_beats', 'id', 'created_at'],
};

const _CHUNK = 500;

// Map `${kind}:${entity_id}` → { created, updated } als Julian Day (Zahl, null
// ohne Wert). julianday() liest ISO+Z wie das alte «YYYY-MM-DD HH:MM:SS» gleich,
// ein String-Vergleich der gemischten Formate taete das nicht.
function entityDates(rows) {
  const out = new Map();
  const idsByKind = new Map();
  for (const r of rows) {
    if (!DATE_SOURCES[r.kind]) continue;
    if (!idsByKind.has(r.kind)) idsByKind.set(r.kind, new Set());
    idsByKind.get(r.kind).add(r.entity_id);
  }
  for (const [kind, idSet] of idsByKind) {
    const [table, pk, createdCol] = DATE_SOURCES[kind];
    const ids = [...idSet];
    const created = createdCol ? `COALESCE(${createdCol}, updated_at)` : 'updated_at';
    for (let i = 0; i < ids.length; i += _CHUNK) {
      const part = ids.slice(i, i + _CHUNK);
      try {
        const found = db.prepare(
          `SELECT ${pk} AS id, julianday(${created}) AS created, julianday(updated_at) AS updated
             FROM ${table} WHERE ${pk} IN (${part.map(() => '?').join(',')})`
        ).all(...part);
        for (const f of found) out.set(`${kind}:${f.id}`, { created: f.created, updated: f.updated });
      } catch (e) {
        logger.warn(`[search] Datums-Lookup fehlgeschlagen (${kind}): ${e.message}`);
      }
    }
  }
  return out;
}

// Map book_id → Name.
function bookNames(bookIds) {
  const ids = [...new Set(bookIds.filter(Boolean))];
  if (!ids.length) return new Map();
  try {
    const found = db.prepare(
      `SELECT book_id, name FROM books WHERE book_id IN (${ids.map(() => '?').join(',')})`
    ).all(...ids);
    return new Map(found.map(b => [b.book_id, b.name || '']));
  } catch (e) {
    logger.warn(`[search] Buchnamen-Lookup fehlgeschlagen: ${e.message}`);
    return new Map();
  }
}

// Arbeitsstand je Treffer: Art → [Tabelle, Stufen-Ausdruck, Archiv-Ausdruck].
// Nur Arten mit Stufe. Beats: «verworfen» ist ein eigenes Flag neben der Stufe
// und gewinnt, wie auf dem Plot-Board.
const STATUS_SOURCES = {
  idea: ['ideen', 'status', '0'],
  research: ['research_items', 'status', 'archived'],
  beat: ['plot_beats', "CASE WHEN verworfen = 1 THEN 'verworfen' ELSE status END", '0'],
};

// Map `${kind}:${entity_id}` → { status, archived }. Arten ohne Stufe fehlen.
function entityStatus(rows) {
  const out = new Map();
  const idsByKind = new Map();
  for (const r of rows) {
    if (!STATUS_SOURCES[r.kind]) continue;
    if (!idsByKind.has(r.kind)) idsByKind.set(r.kind, new Set());
    idsByKind.get(r.kind).add(r.entity_id);
  }
  for (const [kind, idSet] of idsByKind) {
    const [table, statusExpr, archivedExpr] = STATUS_SOURCES[kind];
    const ids = [...idSet];
    for (let i = 0; i < ids.length; i += _CHUNK) {
      const part = ids.slice(i, i + _CHUNK);
      try {
        const found = db.prepare(
          `SELECT id, ${statusExpr} AS status, ${archivedExpr} AS archived
             FROM ${table} WHERE id IN (${part.map(() => '?').join(',')})`
        ).all(...part);
        for (const f of found) out.set(`${kind}:${f.id}`, { status: f.status, archived: !!f.archived });
      } catch (e) {
        logger.warn(`[search] Status-Lookup fehlgeschlagen (${kind}): ${e.message}`);
      }
    }
  }
  return out;
}

module.exports = { entityDates, bookNames, entityStatus };
