'use strict';
// Plan gegen Text: die weiteren Abschnitte, auf denen das Ergebnis eines Beats steht
// (docs/plot.md «Plan gegen Text»). `plot_beat_abgleich.page_id` nennt die gezeigte
// Fundstelle; ein Beat über mehrere Abschnitte hängt aber an jedem davon — wird einer
// geändert, gilt die Prüfung nicht mehr. `page_sig` = Text beim Prüfen.
module.exports = {
  version: 424,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS plot_beat_abgleich_stellen (
        beat_id  INTEGER NOT NULL REFERENCES plot_beats(id) ON DELETE CASCADE,
        page_id  INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
        page_sig TEXT    NOT NULL,
        PRIMARY KEY (beat_id, page_id)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_plot_beat_abgleich_stellen_page ON plot_beat_abgleich_stellen(page_id)');
  },
};
