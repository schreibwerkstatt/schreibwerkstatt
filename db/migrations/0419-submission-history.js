'use strict';
// Einreichungen (docs/einreichungen.md): Verlauf je Einreichung und drei Felder.
//
// `book_submission_events`: jeder Schritt mit Kalendertag und Notiz — jeder
// Statuswechsel (vom Server geschrieben) sowie «nachgefasst», «nachgereicht» und
// freie Notizen. `snapshot_id` = der Text, der bei DIESEM Schritt hinausging
// (Einsendung, Nachreichung); SET NULL, weil eine gelöschte Fassung den Verlauf
// nicht mitnimmt. Die Zeile der Einreichung bleibt der aktuelle Stand.
//
// `deadline_on` = Einsendeschluss, `url`/`email` = Ausschreibung bzw. Weg dorthin.
const DAY = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

module.exports = {
  version: 419,
  up(db) {
    const cols = db.pragma('table_info(book_submissions)').map(c => c.name);
    if (!cols.includes('deadline_on')) {
      db.exec(`ALTER TABLE book_submissions ADD COLUMN deadline_on TEXT CHECK (deadline_on IS NULL OR deadline_on ${DAY})`);
    }
    if (!cols.includes('url')) db.exec('ALTER TABLE book_submissions ADD COLUMN url TEXT');
    if (!cols.includes('email')) db.exec('ALTER TABLE book_submissions ADD COLUMN email TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS book_submission_events (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        submission_id INTEGER NOT NULL REFERENCES book_submissions(id) ON DELETE CASCADE,
        kind          TEXT    NOT NULL
                        CHECK(kind IN ('geplant','gesendet','angefordert','zusage','absage','keine_antwort','zurueckgezogen',
                                       'nachgefasst','nachgereicht','notiz')),
        on_date       TEXT    NOT NULL CHECK(on_date ${DAY}),
        note          TEXT,
        snapshot_id   INTEGER REFERENCES book_snapshots(id) ON DELETE SET NULL,
        created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_submission_events_submission ON book_submission_events(submission_id, on_date)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_submission_events_snapshot ON book_submission_events(snapshot_id)');

    // Bestand: aus den gespeicherten Daten Einsendung und letzte Antwort.
    db.exec(`
      INSERT INTO book_submission_events (submission_id, kind, on_date, snapshot_id, created_at)
      SELECT id, 'gesendet', sent_on, snapshot_id, strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM book_submissions WHERE sent_on IS NOT NULL AND status <> 'geplant'
    `);
    db.exec(`
      INSERT INTO book_submission_events (submission_id, kind, on_date, created_at)
      SELECT id, status, response_on, strftime('%Y-%m-%dT%H:%M:%fZ','now')
      FROM book_submissions WHERE response_on IS NOT NULL AND status IN ('angefordert','zusage','absage')
    `);
  },
};
