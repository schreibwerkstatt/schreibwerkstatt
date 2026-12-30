'use strict';
// Lese-Abfragen des Druckreife-Checks (lib/druckreife.js, docs/druckreife.md),
// die keinen fertigen Lesepfad in ihrer Domäne haben. Nur lesend.

const { db } = require('./connection');

// Offene Review-Punkte eines Buchs aus Share-Links und Word-Rückläufen
// (review_imports, docs/word-review.md): Leser-Threads, die niemand erledigt
// hat, und Änderungsvorschläge, über die noch nicht entschieden ist. Die
// Sichtbarkeit ist dieselbe wie bei db/share-comments.js
// #openReaderCommentsForBook: der Buch-Owner (`allLinks`) sieht alle Links und
// Importe des Buchs, alle anderen nur ihre eigenen. Ein offener Vorschlag zählt
// auch in einem erledigten Thread (wie db/share-review.js#reviewState).
const _OPEN_ROOT = `sc.parent_id IS NULL
     AND ((sc.is_author = 0 AND sc.resolved_at IS NULL)
          OR sc.suggestion_state = 'open')`;
const _stmtOpenReview = db.prepare(`
  SELECT * FROM (
  SELECT sc.id, sc.anchor_bid, sc.anchor_quote, sc.body, sc.suggestion_state,
         sl.kind, sl.page_id, sc.created_at
    FROM share_comments sc
    JOIN share_links sl ON sl.token = sc.share_token
   WHERE sl.book_id = @book AND (@all OR sl.owner_email = @me) AND sl.page_deletion_id IS NULL
     AND ${_OPEN_ROOT}
  UNION ALL
  SELECT sc.id, sc.anchor_bid, sc.anchor_quote, sc.body, sc.suggestion_state,
         'import' AS kind, NULL AS page_id, sc.created_at
    FROM share_comments sc
    JOIN review_imports ri ON ri.id = sc.import_id
   WHERE ri.book_id = @book AND (@all OR ri.created_by = @me)
     AND ${_OPEN_ROOT}
  ) ORDER BY created_at ASC, id ASC
`);

function openReviewItemsForBook(viewerEmail, bookId, { allLinks = false } = {}) {
  return _stmtOpenReview.all({ book: parseInt(bookId), all: allLinks ? 1 : 0, me: viewerEmail });
}

module.exports = { openReviewItemsForBook };
