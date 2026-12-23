'use strict';
// Ablage (docs/ablage.md): Notiz je Passage und Vermerk «eingefügt».
//
//   note         Freitext des Autors, warum die Passage aufgehoben wurde
//                (NULL = keine Notiz). Inline in der Ablage-Liste bearbeitet.
//   inserted_at  wann die Passage zuletzt in den Text eingefügt wurde (NULL =
//                noch nie). Die Passage bleibt nach dem Einfügen liegen; der
//                Vermerk zeigt, was schon zurück im Text ist.
module.exports = {
  version: 413,
  up(db) {
    const cols = db.pragma('table_info(book_stash)').map(c => c.name);
    if (!cols.includes('note')) db.exec('ALTER TABLE book_stash ADD COLUMN note TEXT');
    if (!cols.includes('inserted_at')) db.exec('ALTER TABLE book_stash ADD COLUMN inserted_at TEXT');
  },
};
