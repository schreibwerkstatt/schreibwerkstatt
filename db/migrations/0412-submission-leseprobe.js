'use strict';
// Leseprobe-Vorgabe je Einreichung (docs/einreichungen.md «Unterlagen-Paket»):
// was der Empfänger als Leseprobe verlangt — die ersten N Kapitel oder N
// Normseiten (lib/leseprobe.js). Beide NULL = keine Vorgabe (das Paket nimmt
// den Default). Das Paket schneidet die Leseprobe danach.
module.exports = {
  version: 412,
  up(db) {
    const cols = db.pragma('table_info(book_submissions)').map(c => c.name);
    if (!cols.includes('leseprobe_unit')) {
      db.exec(`ALTER TABLE book_submissions ADD COLUMN leseprobe_unit TEXT
                 CHECK (leseprobe_unit IS NULL OR leseprobe_unit IN ('chapters','normseiten'))`);
    }
    if (!cols.includes('leseprobe_n')) {
      db.exec(`ALTER TABLE book_submissions ADD COLUMN leseprobe_n INTEGER
                 CHECK (leseprobe_n IS NULL OR (leseprobe_n BETWEEN 1 AND 5000))`);
    }
  },
};
