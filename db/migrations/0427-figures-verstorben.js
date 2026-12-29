'use strict';
// Tod einer Figur als Stammdatum des Autors (docs/figur-alter.md «Verstorben»):
//
// figures.verstorben: 0|1 — die Figur ist tot, auch ohne bekanntes Datum.
// figures.todestag:   freies Datum wie `geburtstag` («1972», «3. Mai 1972»), gelesen
//   von lib/figure-death.js. Ein gesetztes Datum heisst immer `verstorben = 1`
//   (db/figures/patch.js).
module.exports = {
  version: 427,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(figures)').all().map(c => c.name));
    if (!cols.has('verstorben')) {
      db.exec('ALTER TABLE figures ADD COLUMN verstorben INTEGER NOT NULL DEFAULT 0 CHECK(verstorben IN (0, 1))');
    }
    if (!cols.has('todestag')) db.exec('ALTER TABLE figures ADD COLUMN todestag TEXT');
  },
};
