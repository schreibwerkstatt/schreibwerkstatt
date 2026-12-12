'use strict';
// Einreichungen (docs/einreichungen.md): an wen das Manuskript ging, wann, mit
// welchen Unterlagen und mit welcher Antwort. Pro Buch, nicht pro Konto — die
// Mitautoren sehen dieselbe Liste.
//
// `snapshot_id` hält fest, welcher Text hinausging (die Fassung, die beim
// Einreichen eingefroren bzw. als unverändert wiederverwendet wurde). SET NULL:
// eine gelöschte Fassung nimmt die Einreichung nicht mit.
// Datumsfelder sind Kalendertage (YYYY-MM-DD), keine Zeitpunkte — darum `*_on`
// und kein ISO+Z.
module.exports = {
  version: 388,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS book_submissions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id      INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        recipient    TEXT    NOT NULL,
        kind         TEXT    NOT NULL DEFAULT 'agentur'
                       CHECK(kind IN ('agentur','verlag','wettbewerb','stipendium','sonstiges')),
        contact      TEXT,
        status       TEXT    NOT NULL DEFAULT 'gesendet'
                       CHECK(status IN ('geplant','gesendet','angefordert','zusage','absage','keine_antwort','zurueckgezogen')),
        materials    TEXT    NOT NULL DEFAULT '[]',
        sent_on      TEXT    CHECK(sent_on IS NULL OR sent_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        follow_up_on TEXT    CHECK(follow_up_on IS NULL OR follow_up_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        response_on  TEXT    CHECK(response_on IS NULL OR response_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        snapshot_id  INTEGER REFERENCES book_snapshots(id) ON DELETE SET NULL,
        notes        TEXT,
        created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_submissions_book ON book_submissions(book_id, sent_on)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_submissions_snapshot ON book_submissions(snapshot_id)');
  },
};
