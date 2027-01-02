'use strict';
// Beziehungsprüfung: Befunde, die der Autor als Fehlalarm markiert hat
// (docs/finetuning/qualitaet.md#beziehungsprüfung, db/figures/relation-dismissals.js).
//
// Die Prüfung rechnet jedes Mal neu und ein Befund hat keine eigene ID. Kennung ist
// darum Regel + Art der Quellen (`signature`: Beziehungstypen, «event», «bio.<feld>»)
// + die beteiligten Figuren (Brücke). Beziehungs- und Ereignis-IDs taugen nicht: die
// Komplettanalyse vergibt sie neu; figures.id bleibt stabil.
//
// `figure_count` hält die Zahl der Figuren beim Markieren: fällt eine davon weg
// (CASCADE der Brücke), passt die Marke auf nichts mehr, statt auf einen anderen
// Befund mit weniger Figuren.
module.exports = {
  version: 426,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS relation_check_dismissals (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id      INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        user_email   TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        rule         TEXT    NOT NULL,
        signature    TEXT    NOT NULL,
        figure_count INTEGER NOT NULL,
        created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_relcheck_dis_book ON relation_check_dismissals(book_id);
      CREATE INDEX IF NOT EXISTS idx_relcheck_dis_user ON relation_check_dismissals(user_email);
      CREATE TABLE IF NOT EXISTS relation_check_dismissal_figures (
        dismissal_id INTEGER NOT NULL REFERENCES relation_check_dismissals(id) ON DELETE CASCADE,
        figure_id    INTEGER NOT NULL REFERENCES figures(id) ON DELETE CASCADE,
        PRIMARY KEY (dismissal_id, figure_id)
      );
      CREATE INDEX IF NOT EXISTS idx_relcheck_disfig_figure ON relation_check_dismissal_figures(figure_id);
    `);
  },
};
