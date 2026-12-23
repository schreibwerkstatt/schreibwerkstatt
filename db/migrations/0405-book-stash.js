'use strict';
// Ablage (docs/ablage.md): Zwischenablage je Buch für Passagen, die beim
// Schreiben herausgeschnitten wurden. Pro Buch, nicht pro Konto — alle
// Mitautoren sehen dieselbe Ablage.
//
//   html        bereinigtes Passage-HTML (cleanPageHtml, ohne data-bid: die IDs
//               vergibt der Editor beim Wiedereinfügen neu)
//   page_id     Herkunfts-Abschnitt. SET NULL: ein gelöschter Abschnitt nimmt
//               die abgelegte Passage nicht mit — sie war ja gerade der Text,
//               den man aufheben wollte.
//   user_email  wer abgelegt hat. SET NULL: löscht ein Mitautor sein Konto,
//               bleibt die Passage im (fremden) Buch, nur die Zuschreibung fällt.
module.exports = {
  version: 405,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS book_stash (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id     INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        page_id     INTEGER REFERENCES pages(page_id) ON DELETE SET NULL,
        user_email  TEXT    REFERENCES app_users(email) ON DELETE SET NULL,
        html        TEXT    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_stash_book ON book_stash(book_id, created_at)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_stash_page ON book_stash(page_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_book_stash_user ON book_stash(user_email)');
  },
};
