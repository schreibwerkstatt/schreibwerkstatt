'use strict';
// SQL des Quellen-Werkzeugs der Chats (routes/jobs/chat-tools/tools-sources.js):
// welche Quellen an einer Stelle des Buchs belegt sind. Liste, Detail und
// Belegstellen einer Quelle kommen aus der Facade db/sources.js.

const { db } = require('../connection');
const { chapterSubtreeFilter } = require('../book-order');

const _stmtAtPage = db.prepare(`
  SELECT DISTINCT sc.source_id
    FROM source_citations sc
    JOIN pages p ON p.page_id = sc.page_id
   WHERE p.book_id = ? AND sc.page_id = ?
`);

/**
 * ids der Quellen, die an einem Abschnitt bzw. in einem Kapitel (inkl.
 * Unterkapiteln) belegt sind — laut Fund-Index `source_citations`, auch in
 * ausgeschlossenen Kapiteln (Arbeitsansicht, nicht Export).
 * @param {number} bookId
 * @param {{ pageId?: number, chapterId?: number }} place
 * @returns {number[]}
 */
function sourceIdsAtPlace(bookId, { pageId = null, chapterId = null } = {}) {
  if (pageId) return _stmtAtPage.all(bookId, pageId).map(r => r.source_id);
  if (!chapterId) return [];
  const f = chapterSubtreeFilter('p.chapter_id', chapterId);
  return db.prepare(`
    SELECT DISTINCT sc.source_id
      FROM source_citations sc
      JOIN pages p ON p.page_id = sc.page_id
     WHERE p.book_id = ? AND ${f.sql}
  `).all(bookId, ...f.params).map(r => r.source_id);
}

module.exports = { sourceIdsAtPlace };
