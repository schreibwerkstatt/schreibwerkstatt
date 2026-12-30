'use strict';
// Feld-Schutz (db/manual-fields.js) auch für Zeitstrahl-Ereignisse, Buchfakten und
// Beziehungen: `manual_fields` = JSON-Array der vom Autor geänderten Felder. Kein Backfill:
// eine gepflegte Zeile ohne Feldliste schützt alle Felder, wie bisher.
module.exports = {
  version: 433,
  up(db) {
    for (const t of ['zeitstrahl_events', 'world_facts', 'figure_relations']) {
      const cols = db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
      if (!cols.includes('manual_fields')) db.exec(`ALTER TABLE ${t} ADD COLUMN manual_fields TEXT`);
    }
  },
};
