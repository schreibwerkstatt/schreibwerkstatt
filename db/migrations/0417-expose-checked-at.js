'use strict';
// book_exposes.checked_at: wann der Lauf zuletzt gegen den Buchstand bestätigt
// wurde. Ein Exposé-Lauf mit unveränderter Eingabe-Signatur legt keine neue
// Zeile an (db/expose.js#insertExpose), frischt aber diesen Stempel auf. Der
// Druckreife-Check (lib/druckreife.js, «Exposé veraltet») vergleicht die
// Abschnitte gegen COALESCE(checked_at, created_at) — sonst bliebe der Hinweis
// nach einem bestätigenden Lauf für immer stehen. NULL = nie bestätigt, es
// gilt created_at. Kein Default: SQLite erlaubt bei ADD COLUMN keinen
// nicht-konstanten.

module.exports = {
  version: 417,
  up(db) {
    db.exec(`ALTER TABLE book_exposes ADD COLUMN checked_at TEXT`);
  },
};
