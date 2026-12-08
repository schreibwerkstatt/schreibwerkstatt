'use strict';
// page_revisions: zwei Absicherungen fuer den Revisions-Dedup
// (docs/revisionen.md → «Schreibweg»).
//
// 1. `canon_hash` — Hash der kanonischen Form (db/page-revisions.js#canonHash).
//    Der Dedup vergleicht damit zwei Hashes, statt bei jedem Autosave den Body
//    der juengsten Revision zu lesen und beide Bodies per Regex zu
//    kanonisieren. Kein Backfill: eine Zeile ohne Hash wird beim Vergleich wie
//    bisher aus ihrem Body kanonisiert; ab ihrer Nachfolgerin traegt jede neue
//    Revision den Hash.
// 2. Partieller UNIQUE-Index auf (page_id, created_at) fuer `source='offline'`
//    — die Idempotenz der nachgereichten Offline-Zwischenstaende (je Abschnitt
//    und Zeitpunkt hoechstens einer) haelt dann die Datenbank, nicht nur die
//    Vorpruefung im Schreibpfad. Bestehende Dubletten fallen vorher (die
//    aelteste Zeile bleibt).

module.exports = {
  version: 380,
  up(db) {
    db.exec(`
      ALTER TABLE page_revisions ADD COLUMN canon_hash TEXT;
      DELETE FROM page_revisions
       WHERE source = 'offline'
         AND id NOT IN (SELECT MIN(id) FROM page_revisions WHERE source = 'offline' GROUP BY page_id, created_at);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_page_revisions_offline_at
        ON page_revisions(page_id, created_at) WHERE source = 'offline';
    `);
  },
};
