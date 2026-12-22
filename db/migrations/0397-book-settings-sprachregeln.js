'use strict';
// Sprachkonventionen eines Buchs. Erlaubte Werte: lib/book-settings-values.js,
// Prompt-Wortlaut: public/js/prompts/core.js#_bookContextParts.
//
// book_settings.gender_schreibweise: gewollte Gender-Schreibweise (stern, doppelpunkt,
//   paarform, neutral, maskulinum); NULL = nicht vorgegeben. Lektorat und Chats
//   melden die gewählte Form nicht als Fehler und schlagen keine andere vor.
// book_settings.ansprache: Anrede der Leser (du, sie); NULL = keine Vorgabe.
// book_settings.mundart_dialoge: 1 = Mundart in wörtlicher Rede ist gewollt
//   (Figurenstimme), dortige Schreibweisen sind keine Fehler.
module.exports = {
  version: 397,
  up(db) {
    const bs = new Set(db.prepare('PRAGMA table_info(book_settings)').all().map(c => c.name));
    if (!bs.has('gender_schreibweise')) db.exec('ALTER TABLE book_settings ADD COLUMN gender_schreibweise TEXT');
    if (!bs.has('ansprache')) db.exec('ALTER TABLE book_settings ADD COLUMN ansprache TEXT');
    if (!bs.has('mundart_dialoge')) db.exec('ALTER TABLE book_settings ADD COLUMN mundart_dialoge INTEGER NOT NULL DEFAULT 0');
  },
};
