'use strict';
// Ablage (`book_stash`, Migration 0405): Passagen, die beim Schreiben aus dem
// Text genommen und für später aufgehoben wurden. Pro Buch, für alle Mitautoren
// sichtbar. Schreib-/Leseweg: routes/stash.js. Doku: docs/ablage.md.
//
// Der Name des Herkunfts-Abschnitts kommt zur Lesezeit per JOIN (keine
// Snapshot-Spalte, db/CLAUDE.md); wer abgelegt hat, zeigt der Client per
// `x-user-chip` aus `user_email`. `page_id` ist NULL, wenn der Abschnitt
// gelöscht wurde, in ein anderes Buch gewandert ist oder beim Ablegen nicht zu
// diesem Buch gehörte; ein gelöschtes Konto lässt `user_email` NULL zurück.

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

// Obergrenze je Passage (Zeichen bereinigtes HTML): ein grosser Abschnitt passt
// hinein, eine ganze Buchkopie nicht. Spiegel im Browser:
// public/js/ablage/ablage-html.js#STASH_MAX_HTML (gegated: tests/unit/ablage.test.mjs).
const STASH_MAX_HTML = 200000;

const _select = `
  SELECT s.id, s.book_id, s.page_id, s.user_email, s.html, s.created_at,
         p.page_name AS page_name
  FROM book_stash s
  LEFT JOIN pages p ON p.page_id = s.page_id`;

function _row(r) {
  if (!r) return null;
  return {
    id: r.id,
    book_id: r.book_id,
    page_id: r.page_id ?? null,
    page_name: r.page_name ?? null,
    user_email: r.user_email ?? null,
    html: r.html,
    created_at: r.created_at,
  };
}

/** Neueste zuerst. */
function listStash(bookId) {
  return db.prepare(`${_select} WHERE s.book_id = ? ORDER BY s.created_at DESC, s.id DESC`).all(bookId).map(_row);
}

function getStashEntry(bookId, id) {
  return _row(db.prepare(`${_select} WHERE s.book_id = ? AND s.id = ?`).get(bookId, id));
}

/** `html` ist vom Aufrufer bereinigt (routes/stash.js). `pageId` zählt nur,
 *  wenn der Abschnitt zu diesem Buch gehört — sonst NULL (eine fremde page_id
 *  stünde sonst als Herkunft in der Ablage eines anderen Buchs). */
function createStashEntry(bookId, { pageId = null, userEmail = null, html }) {
  const res = db.prepare(`
    INSERT INTO book_stash (book_id, page_id, user_email, html, created_at)
    VALUES (@book, (SELECT page_id FROM pages WHERE page_id = @page AND book_id = @book), @email, @html, ${NOW_ISO_SQL})
  `).run({ book: bookId, page: pageId, email: userEmail, html });
  return getStashEntry(bookId, Number(res.lastInsertRowid));
}

function deleteStashEntry(bookId, id) {
  return db.prepare('DELETE FROM book_stash WHERE book_id = ? AND id = ?').run(bookId, id).changes > 0;
}

module.exports = { STASH_MAX_HTML, listStash, getStashEntry, createStashEntry, deleteStashEntry };
