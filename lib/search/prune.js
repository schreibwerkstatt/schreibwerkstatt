'use strict';
// Teil der Volltextsuche (Facade lib/search.js re-exportiert `pruneOrphans`).
//
// Indexzeilen ohne Quellzeile entfernen — nach Löschwegen, die per FK-CASCADE an
// den Einzel-Removes vorbeigehen (Konto-Löschung: Ideen, Beats …). FTS5 kennt
// keine FKs. Vollscan über den Index: nur für seltene Wege.

const { db } = require('../../db/connection');
const logger = require('../../logger');

// Quelltabelle je Art (PK-Spalte). Neue Art in lib/search.js#VALID_KINDS ⇒ hier mit.
const SOURCE_TABLES = {
  book: ['books', 'book_id'], chapter: ['chapters', 'chapter_id'], page: ['pages', 'page_id'],
  figure: ['figures', 'id'], location: ['locations', 'id'], scene: ['figure_scenes', 'id'],
  idea: ['ideen', 'id'], song: ['songs', 'id'], research: ['research_items', 'id'], beat: ['plot_beats', 'id'],
};

// Liefert die Zahl entfernter Einträge (Haupt-Index).
function pruneOrphans() {
  let removed = 0;
  db.transaction(() => {
    for (const [kind, [table, pk]] of Object.entries(SOURCE_TABLES)) {
      const where = `kind = ? AND entity_id NOT IN (SELECT ${pk} FROM ${table})`;
      removed += db.prepare(`DELETE FROM search_index WHERE ${where}`).run(kind).changes;
      db.prepare(`DELETE FROM search_trigram WHERE ${where}`).run(kind);
    }
  })();
  if (removed) logger.info(`[search] ${removed} verwaiste Indexzeilen entfernt.`);
  return removed;
}

module.exports = { pruneOrphans, SOURCE_TABLES };
