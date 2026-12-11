'use strict';
// Beat-Verankerung + Motiv-Erkennung: Cross-Encoder-Wert (`rerank_score`) je
// Fundstelle mitspeichern. Die Jobs holen den Wert bereits aus semanticQuery —
// gespeichert erlaubt er die abgestufte Bestätigung der Beats
// (plot.anchor.confirm_min_rerank, Lese-Zeit) und die geschichtete Dichte-Anzeige
// der Motive, ohne die Trefferliste zu filtern (Recall bleibt).
// Nullable: Alt-Läufe, wörtliche Trigger-Treffer und Treffer ohne Reranker-
// Bewertung (Reranker aus, Kandidat hinter dem Pool) tragen keinen Wert.

module.exports = {
  version: 382,
  up(db) {
    db.exec(`
      ALTER TABLE plot_beat_occurrences ADD COLUMN rerank_score REAL;
      ALTER TABLE motif_occurrences ADD COLUMN rerank_score REAL;
    `);
  },
};
