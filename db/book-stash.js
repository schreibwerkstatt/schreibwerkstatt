'use strict';
// Ablage (`book_stash`, Migrationen 0405 + 0413, Bilder 0434): Passagen, die beim Schreiben aus dem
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
const { copyImagesToStash, moveStashImagesToPage } = require('./page-images');
// Grenzen und Text-Regeln teilen Server und Browser (public/js/ablage/ablage-text.js).
const { STASH_MAX_HTML } = require('../lib/ablage-text');

const _select = `
  SELECT s.id, s.book_id, s.page_id, s.user_email, s.html, s.note, s.created_at, s.inserted_at,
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
    note: r.note ?? null,
    created_at: r.created_at,
    inserted_at: r.inserted_at ?? null,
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
 *  stünde sonst als Herkunft in der Ablage eines anderen Buchs).
 *  `canReadBook(bookId)`: darf der User die Bilder dieses Buchs lesen? Nur dann
 *  bekommt die Passage eigene Kopien; sie hängt danach nicht mehr am Abschnitt. */
async function createStashEntry(bookId, { pageId = null, userEmail = null, html, note = null, canReadBook = () => false }) {
  const res = db.prepare(`
    INSERT INTO book_stash (book_id, page_id, user_email, html, note, created_at)
    VALUES (@book, (SELECT page_id FROM pages WHERE page_id = @page AND book_id = @book), @email, @html, @note, ${NOW_ISO_SQL})
  `).run({ book: bookId, page: pageId, email: userEmail, html, note });
  const id = Number(res.lastInsertRowid);
  // Keine Transaktion um das Kopieren (es gibt zwischendurch ab): scheitert es,
  // verschwindet der Eintrag samt Kopien, und der Aufrufer meldet den Fehler.
  try {
    const own = await copyImagesToStash(id, html, canReadBook);
    if (own !== html) db.prepare('UPDATE book_stash SET html = ? WHERE id = ?').run(own, id);
  } catch (e) {
    db.prepare('DELETE FROM book_stash WHERE id = ?').run(id);
    throw e;
  }
  return getStashEntry(bookId, id);
}

/** `toPageId`: die Passage wurde in diesen Abschnitt eingefügt — ihre Bilder gehen
 *  an ihn über, statt mit ihr zu verschwinden (der Aufrufer prüft das Buch). */
async function deleteStashEntry(bookId, id, { toPageId = null } = {}) {
  if (toPageId && getStashEntry(bookId, id)) await moveStashImagesToPage(id, toPageId);
  return db.prepare('DELETE FROM book_stash WHERE book_id = ? AND id = ?').run(bookId, id).changes > 0;
}

function isPageInBook(pageId, bookId) {
  return !!db.prepare('SELECT 1 FROM pages WHERE page_id = ? AND book_id = ?').get(pageId, bookId);
}

/** Notiz setzen (`note`: Text oder null) und/oder den Vermerk «eingefügt»
 *  auf jetzt stellen (`inserted: true`). Liefert die Zeile oder null. */
function updateStashEntry(bookId, id, { note, inserted = false } = {}) {
  const sets = [];
  const params = { book: bookId, id };
  if (note !== undefined) { sets.push('note = @note'); params.note = note; }
  if (inserted) sets.push(`inserted_at = ${NOW_ISO_SQL}`);
  if (!sets.length) return getStashEntry(bookId, id);
  const res = db.prepare(`UPDATE book_stash SET ${sets.join(', ')} WHERE book_id = @book AND id = @id`).run(params);
  return res.changes ? getStashEntry(bookId, id) : null;
}

module.exports = { STASH_MAX_HTML, listStash, getStashEntry, createStashEntry, updateStashEntry, deleteStashEntry, isPageInBook };
