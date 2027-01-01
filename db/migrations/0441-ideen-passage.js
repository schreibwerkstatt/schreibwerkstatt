'use strict';
// Textstelle einer Idee (docs/ideen-board.md «Textstelle»): der beim Erfassen
// markierte Wortlaut an einem Abschnitt.
//
//   passage_quote  der markierte Text (NULL = Idee ohne Stelle)
//   passage_bid    Block-ID (`data-bid`), in der die Markierung beginnt
//   passage_start  Zeichenposition im Block; unterscheidet gleiche Wortlaute
module.exports = {
  version: 441,
  up(db) {
    const cols = db.pragma('table_info(ideen)').map(c => c.name);
    if (!cols.includes('passage_quote')) db.exec('ALTER TABLE ideen ADD COLUMN passage_quote TEXT');
    if (!cols.includes('passage_bid')) db.exec('ALTER TABLE ideen ADD COLUMN passage_bid TEXT');
    if (!cols.includes('passage_start')) db.exec('ALTER TABLE ideen ADD COLUMN passage_start INTEGER');
  },
};
