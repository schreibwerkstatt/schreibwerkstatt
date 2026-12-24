'use strict';
// Abfragen der textfokussierten Buch-Chat-Tools
// (routes/jobs/chat-tools/tools-text.js): Scope-Listen für Passagen- und
// Dialogsuche, Seiten-/Kapitel-Kopfdaten, jüngster Seiten-Check, Orts-Lookup
// und Orts-Erwähnungen je Kapitel. Das Tool führt selbst kein SQL aus. Den
// Seitentext selbst lädt das Tool über die Content-Store-Facade; Handler fassen
// `pages`/`chapters`/`books` nie selbst an (CLAUDE.md „Content-Store-Facade als
// einziger Eintrittspunkt"). Optionale Filter werden hier ans SQL gehängt.

const { db } = require('../connection');
require('../migrations');
const { chapterSubtreeFilter } = require('../book-order');
const { qMarks } = require('../../lib/validate');

/** Seiten mit body_html für search_passages. Filter optional: `chapterId`,
 *  `pageId`; null = kein Filter. Ohne ORDER BY — der Aufrufer stellt die
 *  FTS-Kandidaten nach vorn. */
function listPagesForPassageSearch(bookId, { chapterId = null, pageId = null } = {}) {
  const scopeFilters = ['book_id = ?'];
  const scopeParams  = [bookId];
  if (chapterId !== null) {
    const f = chapterSubtreeFilter('chapter_id', chapterId);
    scopeFilters.push(f.sql);
    scopeParams.push(...f.params);
  }
  if (pageId !== null) {
    scopeFilters.push('page_id = ?');
    scopeParams.push(pageId);
  }
  return db.prepare(`
    SELECT page_id, page_name, chapter_id, body_html
    FROM pages
    WHERE ${scopeFilters.join(' AND ')}
  `).all(...scopeParams);
}

/** page_ids eines Kapitels samt Unterkapiteln (ohne Inhalt) — Filter der
 *  Bedeutungssuche, die nur Abschnitts-IDs braucht. */
function listPageIdsInChapter(bookId, chapterId) {
  const f = chapterSubtreeFilter('chapter_id', chapterId);
  return db.prepare(`SELECT page_id FROM pages WHERE book_id = ? AND ${f.sql}`)
    .all(bookId, ...f.params).map(r => r.page_id);
}

/** body_html bestimmter Abschnitte eines Buchs (Namensscan der Ortsfundstellen,
 *  chat-tools/location-mentions.js). Fremde IDs fallen am book_id-Filter heraus. */
function listPageBodies(bookId, pageIds) {
  if (!pageIds.length) return [];
  const out = [];
  for (let i = 0; i < pageIds.length; i += 500) {
    const chunk = pageIds.slice(i, i + 500);
    out.push(...db.prepare(`SELECT page_id, page_name, body_html FROM pages WHERE book_id = ? AND page_id IN (${qMarks(chunk)})`)
      .all(bookId, ...chunk));
  }
  return out;
}

const _stmtPageWithChapter = db.prepare(`
    SELECT p.page_id, p.page_name, p.book_id, c.chapter_id, c.chapter_name
    FROM pages p
    LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
    WHERE p.page_id = ?
  `);

/** `{ page_id, page_name, book_id, chapter_id, chapter_name }` einer Seite oder
 *  undefined. chapter_* sind NULL, wenn das Kapitel fehlt oder in einem anderen
 *  Buch liegt. */
function getPageWithChapter(pageId) {
  return _stmtPageWithChapter.get(pageId);
}

const _stmtChapter = db.prepare('SELECT chapter_id, chapter_name, book_id FROM chapters WHERE chapter_id = ?');

/** `{ chapter_id, chapter_name, book_id }` eines Kapitels oder undefined. */
function getChapterRow(chapterId) {
  return _stmtChapter.get(chapterId);
}

// Ein Kapitel mit genau einem Abschnitt und ohne Unterkapitel ist EIN Ort —
// Kapitel und Abschnitt bezeichnen dieselbe Stelle. Ideen-Vorschläge legen sich
// dort einheitlich an den Abschnitt (lib/idee-anchor.js#canonicalIdeeAnchor,
// docs/ideen-board.md „Einabschnitts-Kapitel"); das Board führt beide Anker in
// einer Bahn (public/js/book/ideen-board/model.js#buildLaneOrder).
const _stmtSoleChapterPage = db.prepare(`
    SELECT p.page_id, p.page_name, p.book_id
    FROM pages p
    WHERE p.chapter_id = ?
      AND (SELECT COUNT(*) FROM pages q WHERE q.chapter_id = p.chapter_id) = 1
      AND NOT EXISTS (SELECT 1 FROM chapters c WHERE c.parent_chapter_id = p.chapter_id)
  `);

/** `{ page_id, page_name, book_id }` des einzigen Abschnitts eines Kapitels ohne
 *  Unterkapitel, sonst undefined. */
function getSoleChapterPage(chapterId) {
  return _stmtSoleChapterPage.get(chapterId);
}

const _stmtPageSoleChapter = db.prepare(`
    SELECT p.chapter_id
    FROM pages p
    WHERE p.page_id = ? AND p.chapter_id IS NOT NULL
      AND (SELECT COUNT(*) FROM pages q WHERE q.chapter_id = p.chapter_id) = 1
      AND NOT EXISTS (SELECT 1 FROM chapters c WHERE c.parent_chapter_id = p.chapter_id)
  `);

/** Gegenrichtung zu getSoleChapterPage: Kapitel-ID, wenn der Abschnitt der
 *  einzige seines Kapitels ohne Unterkapitel ist, sonst null. */
function getPageSoleChapter(pageId) {
  return _stmtPageSoleChapter.get(pageId)?.chapter_id ?? null;
}

/** Seiten mit body_html für get_dialogue in Leserichtung, optional auf
 *  `chapterId` und/oder `pageId` begrenzt. */
function listPagesForDialogue(bookId, { chapterId = null, pageId = null } = {}) {
  let sql = `SELECT p.page_id, p.page_name, p.chapter_id, p.body_html
    FROM pages p
    LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
    WHERE p.book_id = ? AND p.body_html IS NOT NULL`;
  const params = [bookId];
  if (chapterId !== null) {
    const f = chapterSubtreeFilter('p.chapter_id', chapterId);
    sql += ` AND ${f.sql}`; params.push(...f.params);
  }
  if (pageId !== null)    { sql += ' AND p.page_id    = ?'; params.push(pageId); }
  sql += ' ORDER BY c.position, p.position, p.page_id';
  return db.prepare(sql).all(...params);
}

const _stmtLatestPageCheck = db.prepare(`
    SELECT checked_at, error_count, fazit, stilanalyse, model
    FROM page_checks
    WHERE page_id = ? AND user_email IS ?
    ORDER BY checked_at DESC
    LIMIT 1
  `);

/** Jüngster Lektorat-Check einer Seite für einen User (NULL-sicher). */
function getLatestPageCheck(pageId, userEmail) {
  return _stmtLatestPageCheck.get(pageId, userEmail);
}

const _stmtLocationChapters = db.prepare(`
    SELECT lc.chapter_id, c.chapter_name, lc.haeufigkeit
    FROM location_chapters lc
    LEFT JOIN chapters c ON c.chapter_id = lc.chapter_id
    WHERE lc.location_id = ?
    ORDER BY c.position
  `);

/** Kapitel-Erwähnungen eines Orts mit Kapitelname, in Leserichtung. */
function listLocationChaptersWithNames(locationId) {
  return _stmtLocationChapters.all(locationId);
}

module.exports = {
  listPageBodies,
  listPagesForPassageSearch,
  listPageIdsInChapter,
  getPageWithChapter,
  getChapterRow,
  getSoleChapterPage,
  getPageSoleChapter,
  listPagesForDialogue,
  getLatestPageCheck,
  listLocationChaptersWithNames,
};
