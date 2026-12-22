'use strict';
// Art eines Musik-Eintrags der Komplettanalyse (docs/komplett.md, P3-Songs).
//
// songs.art: 'song' (einzelnes Stück), 'album' (Album, Compilation, Soundtrack-Album)
//   oder 'interpret' (reine Band-/Interpreten-Erwähnung ohne konkretes Stück; titel =
//   Interpret). NULL = unbekannt — Bestandszeilen bis zum nächsten Lauf; Leser behandeln
//   NULL wie 'song'.
module.exports = {
  version: 400,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(songs)').all().map(c => c.name));
    if (!cols.has('art')) {
      db.exec("ALTER TABLE songs ADD COLUMN art TEXT CHECK (art IN ('song', 'album', 'interpret'))");
    }
  },
};
