'use strict';
// Ort-Hierarchie aus der Komplettanalyse (docs/schauplaetze.md#hierarchie):
//
// locations.ki_parent_id: der Elternort, den die Analyse zuletzt geliefert hat (Muster
//   ki_typ & Co., Migration 360). «Analyse-Werte übernehmen» stellt daraus wieder her.
//   SET NULL: verschwindet der Elternort, bleibt der Ort ohne Analyse-Vorschlag stehen.
//
// Feld-Schutz «parent» in manual_fields: bisher hat ausschliesslich der Autor Elternorte
//   gesetzt — jeder gesetzte parent_id ist also eine Autoren-Entscheidung und wird vor dem
//   ersten Analyse-Lauf geschützt, damit die Analyse ihn nicht überschreibt.
const FIELDS = ['name', 'typ', 'beschreibung', 'stimmung', 'land', 'parent'];

module.exports = {
  version: 375,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(locations)').all().map(c => c.name));
    if (!cols.has('ki_parent_id')) {
      db.exec('ALTER TABLE locations ADD COLUMN ki_parent_id INTEGER REFERENCES locations(id) ON DELETE SET NULL');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_locations_ki_parent ON locations(ki_parent_id)');

    const rows = db.prepare('SELECT id, manual_fields FROM locations WHERE parent_id IS NOT NULL').all();
    const upd = db.prepare('UPDATE locations SET manual_fields = ?, manually_edited = 1 WHERE id = ?');
    for (const r of rows) {
      let set = [];
      try { set = JSON.parse(r.manual_fields || '[]'); } catch { set = []; }
      if (!Array.isArray(set)) set = [];
      const next = FIELDS.filter(f => f === 'parent' || set.includes(f));
      upd.run(JSON.stringify(next), r.id);
    }
  },
};
