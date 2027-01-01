'use strict';
// Ablage (`book_stash`, Migrationen 0405 + 0413 + 0440, Bilder 0434): Passagen, die beim Schreiben aus dem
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
const { pacedWrites } = require('../lib/yield-loop');
const { copyImagesToStash, moveStashImagesToPage } = require('./page-images');
// Grenzen und Text-Regeln teilen Server und Browser (public/js/ablage/ablage-text.js).
const { STASH_MAX_HTML } = require('../lib/ablage-text');

const _select = `
  SELECT s.id, s.book_id, s.page_id, s.user_email, s.html, s.note, s.created_at, s.inserted_at,
         p.page_name AS page_name
  FROM book_stash s
  LEFT JOIN pages p ON p.page_id = s.page_id`;
// Gelöschtes (rückgängig machbar) sieht niemand mehr; alle Lesewege gehen darüber.
const _live = 's.deleted_at IS NULL';

// So lange bleibt eine gelöschte Passage samt Bildern liegen (purgeDeletedStash).
const DELETED_GRACE_DAYS = 30;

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
  return db.prepare(`${_select} WHERE s.book_id = ? AND ${_live} ORDER BY s.created_at DESC, s.id DESC`).all(bookId).map(_row);
}

function getStashEntry(bookId, id) {
  return _row(db.prepare(`${_select} WHERE s.book_id = ? AND s.id = ? AND ${_live}`).get(bookId, id));
}

/** Anzahl der Passagen, für die Plakette am Kopf-Knopf. */
function countStash(bookId) {
  return db.prepare(`SELECT COUNT(*) AS n FROM book_stash s WHERE s.book_id = ? AND ${_live}`).get(bookId).n;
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
  return (await deleteStashEntries(bookId, [id])).length > 0;
}

// `ids` in Scheiben durch `sql` (Parameter: Buch, ID); liefert die getroffenen.
async function _markEach(bookId, ids, sql) {
  const stmt = db.prepare(sql);
  const hit = [];
  await pacedWrites(db, [...new Set(ids)], (id) => { if (stmt.run(bookId, id).changes) hit.push(id); });
  return hit;
}

/** Aus der Ablage nehmen, rückgängig mit `restoreStashEntries`. Die Zeile und ihre
 *  Bilder bleiben bis zum Nachtlauf: eingefügter Text kann noch auf sie zeigen
 *  (eigene Kopie des Abschnitts gescheitert, Rückgängig auf den Stand davor).
 *  Liefert die IDs, die wirklich in dieser Ablage lagen. */
function deleteStashEntries(bookId, ids) {
  return _markEach(bookId, ids, `UPDATE book_stash SET deleted_at = ${NOW_ISO_SQL} WHERE book_id = ? AND id = ? AND deleted_at IS NULL`);
}

function restoreStashEntries(bookId, ids) {
  return _markEach(bookId, ids, 'UPDATE book_stash SET deleted_at = NULL WHERE book_id = ? AND id = ? AND deleted_at IS NOT NULL');
}

const PAGE_IMG_RE = /\/content\/page-image\/(\d+)/g;
const PAGE_IMG_LIKE = '%/content/page-image/%';

// Bild-ID → Abschnitt desselben Buchs, in dessen Text oder Revision es steht; `null` =
// nur eine Fassung oder ein fremdes Buch zeigt darauf. Ein fremdes bekommt das Bild
// nie: die ID steht im vom User geschriebenen HTML und lässt sich hineinschreiben.
// `bookOf`: Bild-ID → Buch der Passage.
function _imageUsers(bookOf) {
  const users = new Map();
  const scan = (sql) => {
    for (const row of db.prepare(sql).iterate(PAGE_IMG_LIKE)) {
      for (const m of row.t.matchAll(PAGE_IMG_RE)) {
        const id = Number(m[1]);
        if (!bookOf.has(id) || users.get(id) != null) continue;
        users.set(id, row.book_id === bookOf.get(id) ? row.page_id : null);
      }
    }
  };
  scan('SELECT page_id, book_id, body_html AS t FROM pages WHERE body_html LIKE ?');
  scan('SELECT page_id, book_id, body_html AS t FROM page_revisions WHERE body_html LIKE ?');
  scan('SELECT NULL AS page_id, book_id, content_json AS t FROM book_snapshots WHERE content_json LIKE ?');
  return users;
}

/** Nachtlauf (lib/cache-cleanup.js): Passagen, deren Löschung älter als die Frist
 *  ist, endgültig entfernen. Bilder, auf die ein Abschnitt des Buchs noch zeigt, gehen
 *  vorher an ihn über; zeigt nur anderes darauf, bleibt die Passage liegen. */
function purgeDeletedStash({ now = new Date(), graceDays = DELETED_GRACE_DAYS } = {}) {
  const cutoff = new Date(now.getTime() - graceDays * 86400000).toISOString();
  const expired = db.prepare('SELECT id, book_id FROM book_stash WHERE deleted_at < ?').all(cutoff);
  if (!expired.length) return 0;
  const imagesOf = db.prepare('SELECT id FROM page_images WHERE stash_id = ?');
  const images = new Map(expired.map(({ id }) => [id, imagesOf.all(id).map((r) => r.id)]));
  const bookOf = new Map(expired.flatMap(({ id, book_id }) => images.get(id).map((img) => [img, book_id])));
  const users = bookOf.size ? _imageUsers(bookOf) : new Map();
  const handOver = db.prepare('UPDATE page_images SET page_id = ?, stash_id = NULL WHERE id = ?');
  const del = db.prepare('DELETE FROM book_stash WHERE id = ?');
  let removed = 0;
  db.transaction(() => {
    for (const { id } of expired) {
      const used = images.get(id).filter((img) => users.has(img));
      if (used.some((img) => users.get(img) == null)) continue;
      for (const img of used) handOver.run(users.get(img), img);
      removed += del.run(id).changes;
    }
  })();
  return removed;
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
  const res = db.prepare(`UPDATE book_stash SET ${sets.join(', ')} WHERE book_id = @book AND id = @id AND deleted_at IS NULL`).run(params);
  return res.changes ? getStashEntry(bookId, id) : null;
}

module.exports = { STASH_MAX_HTML, listStash, countStash, getStashEntry, createStashEntry, updateStashEntry, deleteStashEntry, deleteStashEntries, restoreStashEntries, purgeDeletedStash, isPageInBook };
