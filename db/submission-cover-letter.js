'use strict';
// Anschreiben einer Einreichung (`book_submissions.cover_letter`, Migration 0406).
// Eigener Lese-/Schreibweg neben db/book-submissions.js: der Brief ist lang und
// gehört nicht in die Listenantwort der Karte. Konsumenten:
// routes/submission-cover-letter.js, routes/jobs/cover-letter.js.
// Doku: docs/einreichungen.md#anschreiben.
//
// `updated_at` bleibt unberührt: es ist der Bearbeitungsstand des Formulars
// (optimistische Sperre in routes/submissions.js), und der Brief wird nicht im
// Formular bearbeitet — ein gespeicherter Brief soll ein offenes Formular nicht
// als überholt melden.

const { db } = require('./connection');
require('./migrations');

const COVER_LETTER_MAX = 20000;

const _get = db.prepare('SELECT cover_letter FROM book_submissions WHERE book_id = ? AND id = ?');
const _set = db.prepare('UPDATE book_submissions SET cover_letter = ? WHERE book_id = ? AND id = ?');

/** Brief oder '' (Einreichung ohne Brief); null, wenn es die Einreichung nicht gibt. */
function getCoverLetter(bookId, id) {
  const r = _get.get(bookId, id);
  return r ? (r.cover_letter || '') : null;
}

/** Leerer Text löscht den Brief. Liefert false, wenn es die Einreichung nicht gibt. */
function setCoverLetter(bookId, id, text) {
  const v = String(text ?? '').trim() ? String(text).slice(0, COVER_LETTER_MAX) : null;
  return _set.run(v, bookId, id).changes > 0;
}

module.exports = { getCoverLetter, setCoverLetter, COVER_LETTER_MAX };
