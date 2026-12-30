'use strict';
// Figuren ohne Eigennamen («Kellnerin im Rumpel»), docs/komplett.md «Namenlose Figuren».
//
// figures.namenlos: 1 = der Text gibt der Figur keinen Namen, `name` ist eine Umschreibung;
//   0 = sie hat einen; NULL = die Analyse hat es (noch) nicht gesagt, dann leitet
//   public/js/shared/figure-described.js es aus dem Namen ab.
// figure_page_belege: in welchen Abschnitten eine solche Figur auftritt. Die Namenssuche
//   findet sie nicht. `quelle` 'analyse' = von der Komplettanalyse genannt; 'semantik' =
//   Vorschlag der Bedeutungssuche (routes/jobs/figure-locate.js), im UI als Vermutung markiert.
module.exports = {
  version: 435,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(figures)').all().map(c => c.name));
    if (!cols.has('namenlos')) db.exec('ALTER TABLE figures ADD COLUMN namenlos INTEGER CHECK(namenlos IN (0, 1))');
    db.exec(`
      CREATE TABLE IF NOT EXISTS figure_page_belege (
        figure_id INTEGER NOT NULL REFERENCES figures(id) ON DELETE CASCADE,
        page_id   INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
        quelle    TEXT NOT NULL CHECK(quelle IN ('analyse', 'semantik')),
        PRIMARY KEY (figure_id, page_id)
      )`);
    db.exec('CREATE INDEX IF NOT EXISTS idx_figure_page_belege_page ON figure_page_belege(page_id)');
  },
};
