'use strict';
// Schreibhilfen je Buch übersteuern (docs/notebook-editor.md «Schreibhilfen je
// Buch»): Namen vervollständigen, Lesbarkeit je Absatz, Stilmarkierungen gelten
// global aus den Benutzereinstellungen; pro Buch und Person überschreibt
// book_shelf.writing_aids einzelne davon.
//
//   book_shelf.writing_aids — JSON {nameAutocomplete?, readability?, styleMarks?},
//   NULL = nichts übersteuert. Normalisiert von
//   public/js/shared/writing-aids.js#normalizeWritingAids.
module.exports = {
  version: 414,
  up(db) {
    const cols = db.pragma('table_info(book_shelf)').map(c => c.name);
    if (!cols.includes('writing_aids')) {
      db.exec('ALTER TABLE book_shelf ADD COLUMN writing_aids TEXT');
    }
  },
};
