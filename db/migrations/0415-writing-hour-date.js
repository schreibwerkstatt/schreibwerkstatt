'use strict';
// Tageszeit-Histogramm (writing_hour) bekommt den App-Tag: „Meine Statistik"
// zeigt das Tageszeit-Muster damit auch für einen Zeitraum, nicht nur gesamt
// (docs/my-stats.md „Schreibrhythmus").
//
// `date` ist NULL für die bisherigen Zeilen: sie wurden ohne Tag aufsummiert,
// ihr Tag ist unbekannt und lässt sich nicht rekonstruieren (writing_session
// reicht nicht so weit zurück). Solche Zeilen zählen nur im Gesamtbild. Neue
// Zeilen tragen immer ein Datum. Eindeutigkeit über einen UNIQUE-Index statt
// PRIMARY KEY, weil `date` nullbar ist; der Upsert zielt auf ihn.
//
// Recreate (SQLite kann keinen PK ändern): writing_hour ist Blatt-Tabelle —
// niemand referenziert sie, ihre Daten erfüllen die FKs bereits.

module.exports = {
  version: 415,
  up(db) {
    db.exec(`
      DROP TABLE IF EXISTS writing_hour_new;
      CREATE TABLE writing_hour_new (
        user_email TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        book_id    INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        date       TEXT    CHECK(date IS NULL OR date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        hour       INTEGER NOT NULL CHECK(hour >= 0 AND hour <= 23),
        seconds    INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO writing_hour_new (user_email, book_id, date, hour, seconds)
        SELECT user_email, book_id, NULL, hour, seconds FROM writing_hour;
      DROP TABLE writing_hour;
      ALTER TABLE writing_hour_new RENAME TO writing_hour;
      CREATE UNIQUE INDEX IF NOT EXISTS ux_writing_hour_user_book_date_hour ON writing_hour(user_email, book_id, date, hour);
      CREATE INDEX IF NOT EXISTS idx_writing_hour_book ON writing_hour(book_id);
    `);
  },
};
