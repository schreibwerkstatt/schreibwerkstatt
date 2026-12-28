'use strict';
// Manuelle Reihenfolge der Fundstuecke in einer Spalte des Recherche-Status-
// Boards (docs/recherche-board.md). Ordnet nur innerhalb derselben Stufe; der
// Board-Drag schreibt die Spalte als Ganzes neu (1..n). 0 heisst „nie
// einsortiert": steht oben, unter mehreren entscheidet `created_at DESC`.
module.exports = {
  version: 425,
  up(db) {
    const cols = db.prepare('PRAGMA table_info(research_items)').all().map(c => c.name);
    if (!cols.includes('sort_order')) {
      db.exec('ALTER TABLE research_items ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
    }
  },
};
