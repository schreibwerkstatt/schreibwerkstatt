'use strict';
// Seit wann haengt eine Idee an ihrem Ort? `created_at` beantwortet das nur,
// solange sie nie umgezogen ist. Das Veraltet-Signal des Ideen-Boards
// (lib/ideen-rewritten.js) vergleicht den Abschnitt mit seinem Stand zu diesem
// Zeitpunkt — gemessen ab `created_at`, galt eine spaeter zugeordnete Idee
// sofort als «umgeschrieben», weil sich der Abschnitt seit der Anlage geaendert
// hatte, nicht seit der Zuordnung.
//
// Gesetzt beim Anlegen und bei jedem Ortswechsel (db/ideen.js#updateIdee).
// Bestehende Ideen starten mit ihrem Anlegedatum: frueher umgezogene sind so
// wie bisher gemessen, nichts wird schlechter.
module.exports = {
  version: 393,
  up(db) {
    db.exec('ALTER TABLE ideen ADD COLUMN anchored_at TEXT');
    db.exec('UPDATE ideen SET anchored_at = created_at');
  },
};
