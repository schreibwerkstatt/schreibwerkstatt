'use strict';
// Ablage (docs/ablage.md): Löschen mit «Rückgängig».
//
//   deleted_at  wann die Passage gelöscht wurde (NULL = liegt in der Ablage).
//               Gelöschte zeigt keine Liste und kein Export; der Nachtlauf entfernt
//               sie nach der Frist (db/book-stash.js#purgeDeletedStash). Bis dahin
//               leben auch ihre Bilder, auf die eingefügter Text noch zeigen kann.
module.exports = {
  version: 440,
  up(db) {
    const cols = db.pragma('table_info(book_stash)').map(c => c.name);
    if (!cols.includes('deleted_at')) db.exec('ALTER TABLE book_stash ADD COLUMN deleted_at TEXT');
  },
};
