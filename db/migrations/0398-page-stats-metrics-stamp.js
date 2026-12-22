'use strict';
// Stand der Stil-Kennzahlen je Abschnitt. Die Stil-Spalten von page_stats
// (filler_count … opener_counts) schreibt nur der Stil-Index (lib/page-index.js
// über routes/sync.js), `words`/`chars`/`tok` und `cached_at` dagegen auch jeder
// Save (Frontend-Batch, Lazy-Pfad). An `cached_at` liess sich darum weder ablesen,
// wann die Stil-Werte gerechnet wurden, noch ob der Abschnitt seither geändert ist.
//
// page_stats.metrics_at:  Zeitpunkt der letzten Stil-Berechnung (ISO+Z).
// page_stats.metrics_src: `pages.updated_at` des Texts, den sie gemessen hat.
//   Weicht er vom heutigen `pages.updated_at` ab, sind die Stil-Werte veraltet.
// Beide NULL für Bestandszeilen: sie gelten als veraltet, bis der nächste Sync
// (Nachtlauf oder Öffnen der Stil-Karte) sie neu rechnet.
module.exports = {
  version: 398,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(page_stats)').all().map(c => c.name));
    if (!cols.has('metrics_at')) db.exec('ALTER TABLE page_stats ADD COLUMN metrics_at TEXT');
    if (!cols.has('metrics_src')) db.exec('ALTER TABLE page_stats ADD COLUMN metrics_src TEXT');
  },
};
