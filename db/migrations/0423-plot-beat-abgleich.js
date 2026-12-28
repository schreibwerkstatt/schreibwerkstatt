'use strict';
// Plan gegen Text (docs/plot.md «Plan gegen Text»): je Beat das Ergebnis der letzten
// KI-Prüfung am Volltext — erzählt der Abschnitt das geplante Ereignis, und was ist
// anders als geplant. Eine Zeile je Beat (PK = beat_id), geschrieben vom Job
// `plot-abgleich`; CASCADE an Beat und Abschnitt: ohne einen der beiden ist die
// Prüfung hinfällig.
//
// `beat_sig`/`page_sig` = Signatur von Titel+Beschreibung bzw. Abschnittstext zum
// Prüfzeitpunkt (Folgelauf überspringt Unverändertes), `geprueft_at` = Stand, den der
// Job gelesen hat (jünger gespeicherter Text macht die Zeile veraltet).
// `gewollt` = der Autor hat die Abweichung als beabsichtigt abgehakt.
module.exports = {
  version: 423,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS plot_beat_abgleich (
        beat_id     INTEGER PRIMARY KEY REFERENCES plot_beats(id) ON DELETE CASCADE,
        book_id     INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        page_id     INTEGER REFERENCES pages(page_id) ON DELETE CASCADE,
        ergebnis    TEXT    NOT NULL CHECK(ergebnis IN ('passt','abweichung','angedeutet','nicht_gefunden')),
        satz        TEXT,
        zitat       TEXT,
        gewollt     INTEGER NOT NULL DEFAULT 0 CHECK(gewollt IN (0,1)),
        beat_sig    TEXT    NOT NULL,
        page_sig    TEXT,
        model       TEXT,
        geprueft_at TEXT    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_plot_beat_abgleich_book ON plot_beat_abgleich(book_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_plot_beat_abgleich_page ON plot_beat_abgleich(page_id)');
  },
};
