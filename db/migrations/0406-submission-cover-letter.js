'use strict';
// Anschreiben je Einreichung (docs/einreichungen.md#anschreiben): KI-Entwurf
// bzw. Autorfassung des Begleitbriefs an genau diesen Empfänger. Eine Spalte,
// keine Historie — ein neuer Entwurf ersetzt den alten nach Rückfrage. Alles,
// was der Brief zitiert (Exposé, Vita, Umfang), bleibt an seinem Ort und wird
// nicht mitgespeichert.
module.exports = {
  version: 406,
  up(db) {
    const cols = db.prepare('PRAGMA table_info(book_submissions)').all().map(c => c.name);
    if (!cols.includes('cover_letter')) db.exec('ALTER TABLE book_submissions ADD COLUMN cover_letter TEXT');
  },
};
