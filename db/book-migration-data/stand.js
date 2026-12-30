'use strict';
// «Stand» der Karten (analysis_stand) im Analyse-Block des .swbook: wann die KI die
// mitreisenden Kataloge ausgewertet hat.
const { db } = require('../connection');

const STAND_QUERY = 'SELECT bereich, analysed_at, model, delta FROM analysis_stand WHERE book_id = ? AND user_email IS ?';

function restoreStand(bookId, email, rows) {
  if (!email) return;
  // OR IGNORE: ein Bereich, den diese Instanz nicht kennt (CHECK), fällt weg.
  const ins = db.prepare('INSERT OR IGNORE INTO analysis_stand (book_id, user_email, bereich, analysed_at, model, delta) VALUES (?, ?, ?, ?, ?, ?)');
  for (const r of rows) {
    if (r.bereich && r.analysed_at) ins.run(bookId, email, r.bereich, r.analysed_at, r.model ?? null, r.delta ? 1 : 0);
  }
}

module.exports = { STAND_QUERY, restoreStand };
