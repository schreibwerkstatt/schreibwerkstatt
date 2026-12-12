'use strict';
// Schreibsprints (docs/my-stats.md#sprints): eine Zeile je abgeschlossenem
// Sprint aus dem Header. Zeichen vorher/nachher sind die Live-Summe des Buchs
// (dieselbe Quelle wie der Heute-Ring), die Zeit die Wanduhr des Sprints.
// Pro Konto (CASCADE: Konto weg = Sprints weg) und pro Buch (CASCADE: reine
// Statistik des Buchs, reist wie writing_session im .swbook mit).
module.exports = {
  version: 387,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS writing_sprints (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        user_email      TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        book_id         INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        started_at      TEXT    NOT NULL,
        ended_at        TEXT    NOT NULL,
        seconds         INTEGER NOT NULL CHECK(seconds >= 0),
        planned_seconds INTEGER CHECK(planned_seconds IS NULL OR planned_seconds > 0),
        goal_chars      INTEGER CHECK(goal_chars IS NULL OR goal_chars > 0),
        chars_start     INTEGER NOT NULL CHECK(chars_start >= 0),
        chars_end       INTEGER NOT NULL CHECK(chars_end >= 0),
        created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_writing_sprints_user ON writing_sprints(user_email, started_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_writing_sprints_book ON writing_sprints(book_id)');
  },
};
