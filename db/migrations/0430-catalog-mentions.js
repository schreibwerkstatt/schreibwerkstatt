'use strict';
// Erwähnungen von Schauplätzen und Songs je Abschnitt, Gegenstück zu
// page_figure_mentions. Reine Ableitung aus dem Text (lib/catalog-mentions.js):
// gefüllt vom nächsten Sync bzw. der nächsten Analyse, darum hier kein Backfill.
module.exports = {
  version: 430,
  up(db) {
    for (const [table, col, ref] of [
      ['page_location_mentions', 'location_id', 'locations'],
      ['page_song_mentions', 'song_id', 'songs'],
    ]) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ${table} (
          page_id INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
          ${col} INTEGER NOT NULL REFERENCES ${ref}(id) ON DELETE CASCADE,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (page_id, ${col})
        )
      `);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_${col} ON ${table}(${col})`);
    }
  },
};
