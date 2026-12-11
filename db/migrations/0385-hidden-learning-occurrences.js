'use strict';
// Vom gelernten Gate verworfene Beat-/Motiv-Fundstellen bleiben gespeichert,
// aber ausgeblendet: sie zählen nirgends als Beleg (Drift-Badge, Ist-Dichte,
// Kapitelband, KI-Kontext), lassen sich im Fundstellen-Popover bzw. Motiv-Detail
// aber einblenden und mit 👍 korrigieren. Ohne sie sähe das Modell nie die
// Fundstellen, die es zu Unrecht verwirft.

module.exports = {
  version: 385,
  up(db) {
    db.exec(`
      ALTER TABLE plot_beat_occurrences ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1));
      ALTER TABLE motif_occurrences ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1));
    `);
  },
};
