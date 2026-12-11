'use strict';
// Stabile Active-Learning-Identität für Full-Replace-Fundstellen: Metadaten
// (Modellversion, Query-/Text-Hashes und numerische Features) bleiben beim
// jeweils bewerteten Treffer, unabhängig von seiner neuen Row-ID im nächsten Lauf.

module.exports = {
  version: 384,
  up(db) {
    db.exec(`
      ALTER TABLE plot_beat_occurrences ADD COLUMN learning_json TEXT;
      ALTER TABLE motif_occurrences ADD COLUMN learning_json TEXT;
    `);
  },
};
