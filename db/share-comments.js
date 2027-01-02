'use strict';
// Kommentare der Share-Links und der Word-Rückläufer (share_comments): Leser-
// Self-Service, Owner-Aktionen (Antwort, Erledigt, Löschen) und die Lesepfade
// der zwei Owner-Leisten. Re-exportiert über ./share-links.js (Facade für alle
// bestehenden Aufrufer). Fachlich: docs/share-link.md, docs/word-review.md.
const { db } = require('./connection');
const { NOW_ISO_SQL } = require('./now');

// Herkunft eines Kommentars für die Owner-Aktionen: ein Link-Token (String)
// oder ein Word-Rücklauf `{ importId }` (review_imports, docs/word-review.md).
// Jede Owner-Aktion grenzt ihr SQL auf genau diese Herkunft ein.
function _origin(scope) {
  if (scope && typeof scope === 'object' && scope.importId != null) return { sql: 'import_id = ?', val: scope.importId };
  return { sql: 'share_token = ?', val: scope };
}

// Leser-Kommentar: anonym (is_author 0). Optional verankert
// (anchor_*) und/oder Antwort auf einen Root-Kommentar (parentId). Optionale
// reader_email erlaubt die Reply-Benachrichtigung (Reader hat keinen Account).
// `suggestion` (Review-Modus): Ersatztext fuer die verankerte Stelle → Status 'open'.
function insertComment({
  token, readerName = null, readerEmail = null, readerToken = null, body, ipHash = null,
  parentId = null, anchorBid = null, anchorQuote = null, anchorStart = null, anchorEnd = null,
  suggestion = null,
}) {
  const r = db.prepare(`
    INSERT INTO share_comments
      (share_token, reader_name, reader_email, reader_token, body, ip_hash, parent_id,
       anchor_bid, anchor_quote, anchor_start, anchor_end, suggestion_text, suggestion_state, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
  `).run(token, readerName, readerEmail, readerToken, body, ipHash, parentId,
         anchorBid, anchorQuote, anchorStart, anchorEnd, suggestion, suggestion != null ? 'open' : null);
  return getCommentById(r.lastInsertRowid);
}

// Root-Thread-ID zu einem (Reply- oder Root-)Kommentar dieses Links auflösen.
// Threads bleiben flach (eine Ebene): eine Antwort auf eine Antwort wird unter
// denselben Root gehängt. Liefert die Root-ID oder null (Kommentar gehört nicht
// zu diesem Link / existiert nicht).
function resolveThreadRootId(commentId, scope) {
  const o = _origin(scope);
  const row = db.prepare(`
    SELECT id, parent_id FROM share_comments WHERE id = ? AND ${o.sql}
  `).get(commentId, o.val);
  if (!row) return null;
  return row.parent_id || row.id;
}

// Owner-Antwort auf einen Root-Kommentar: is_author 1 (bleibt stehen, wenn das
// Konto und mit ihm author_email verschwindet), kein Anker
// (erbt den Anker des Roots), kein reader_*-Pfad.
function insertOwnerReply({ token = null, importId = null, parentId, authorEmail, body }) {
  const r = db.prepare(`
    INSERT INTO share_comments
      (share_token, import_id, body, parent_id, author_email, is_author, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ${NOW_ISO_SQL})
  `).run(importId != null ? null : token, importId, body, parentId, authorEmail);
  return getCommentById(r.lastInsertRowid);
}

function getCommentById(id) {
  return db.prepare(`
    SELECT sc.*, u.display_name AS author_display_name
    FROM share_comments sc
    LEFT JOIN app_users u ON u.email = sc.author_email
    WHERE sc.id = ?
  `).get(id);
}

// Root-Thread als erledigt markieren / wieder oeffnen, nur unter dem Link `token`
// (Rechte: routes/share/api.js#guardComment). Ein offener Aenderungsvorschlag gilt
// dabei als abgelehnt — offen in einem erledigten Thread hielte er `complete` auf falsch.
const _setResolvedTx = db.transaction((id, scope, resolved) => {
  const o = _origin(scope);
  const r = db.prepare(`
    UPDATE share_comments
    SET resolved_at = ${resolved ? NOW_ISO_SQL : 'NULL'}
    WHERE id = ? AND ${o.sql} AND parent_id IS NULL
  `).run(id, o.val);
  if (r.changes > 0 && resolved) {
    db.prepare(`
      UPDATE share_comments
      SET suggestion_state = 'rejected', suggestion_decided_at = ${NOW_ISO_SQL}
      WHERE id = ? AND suggestion_state = 'open'
    `).run(id);
  }
  return r.changes > 0;
});
const setCommentResolved = (id, scope, resolved) => _setResolvedTx(id, scope, resolved);

function listCommentsByToken(token, { order = 'desc' } = {}) {
  const sql = `SELECT sc.id, sc.share_token, sc.parent_id, sc.reader_name, sc.reader_email, sc.reader_token,
                      sc.author_email, sc.is_author, u.display_name AS author_display_name,
                      sc.body, sc.created_at, sc.edited_at, sc.resolved_at,
                      sc.anchor_bid, sc.anchor_quote, sc.anchor_start, sc.anchor_end,
                      sc.suggestion_text, sc.suggestion_state
               FROM share_comments sc
               LEFT JOIN app_users u ON u.email = sc.author_email
               WHERE sc.share_token = ?
               ORDER BY sc.created_at ${order === 'asc' ? 'ASC' : 'DESC'}`;
  return db.prepare(sql).all(token);
}

// Identität (Anzeigename + optionale Mail) aller eigenen Reader-Kommentare dieses
// Tokens nachziehen (Self-Identität via reader_token). Greift nur auf eigene
// Reader-Beiträge (is_author = 0); Owner-Antworten bleiben unberührt.
// name/email = null → entsprechendes Feld leeren (anonymisieren / Mail entfernen).
function updateReaderIdentity(token, readerToken, newName, newEmail) {
  const r = db.prepare(`
    UPDATE share_comments
    SET reader_name = ?, reader_email = ?
    WHERE share_token = ? AND reader_token = ? AND is_author = 0
  `).run(newName, newEmail, token, readerToken);
  return r.changes;
}

// Leser bearbeitet einen eigenen Kommentar (Body). Self-Identität via
// reader_token + is_author = 0 (nie ein Owner-/Fremd-Beitrag). Setzt
// edited_at als „bearbeitet"-Marker. `suggestion` (optional): neuer Ersatztext
// eines eigenen, noch offenen Aenderungsvorschlags (Review-Modus).
function editReaderComment(commentId, token, readerToken, body, suggestion = undefined) {
  if (suggestion !== undefined) {
    const r = db.prepare(`
      UPDATE share_comments
      SET body = ?, suggestion_text = ?, edited_at = ${NOW_ISO_SQL}
      WHERE id = ? AND share_token = ? AND reader_token = ? AND is_author = 0
        AND suggestion_state = 'open'
    `).run(body, suggestion, commentId, token, readerToken);
    return r.changes > 0;
  }
  const r = db.prepare(`
    UPDATE share_comments
    SET body = ?, edited_at = ${NOW_ISO_SQL}
    WHERE id = ? AND share_token = ? AND reader_token = ? AND is_author = 0
  `).run(body, commentId, token, readerToken);
  return r.changes > 0;
}

// Owner-Loeschen unter der Herkunft `scope` (Rechte prueft die Route).
function deleteComment(commentId, scope) {
  const o = _origin(scope);
  const r = db.prepare(`
    DELETE FROM share_comments WHERE id = ? AND ${o.sql}
  `).run(commentId, o.val);
  return r.changes > 0;
}

// Eigener Reader-Kommentar (Self-Identität via reader_token, is_author = 0)
// unter genau diesem Link. Liefert {id, parent_id} oder undefined — Basis für die
// Route, um „nicht gefunden / nicht meiner" von „hat Antworten" zu trennen.
function getReaderComment(commentId, token, readerToken) {
  return db.prepare(`
    SELECT id, parent_id, suggestion_state FROM share_comments
    WHERE id = ? AND share_token = ? AND reader_token = ? AND is_author = 0
  `).get(commentId, token, readerToken);
}

// Mailadressen der Leser, die in einem Thread geantwortet haben (ohne Root) —
// Empfaenger bei einer Owner-Antwort (lib/notify.js#maybeNotifyReaderReply).
function listThreadReaderEmails(rootId) {
  return db.prepare(`
    SELECT DISTINCT reader_email FROM share_comments
    WHERE parent_id = ? AND is_author = 0 AND reader_email IS NOT NULL AND reader_email <> ''
  `).all(rootId).map(r => r.reader_email);
}

function commentHasReplies(commentId) {
  return !!db.prepare('SELECT 1 FROM share_comments WHERE parent_id = ? LIMIT 1').get(commentId);
}

// Leser löscht einen eigenen Kommentar. Match über reader_token (kein Auth) +
// is_author = 0, damit nie ein Owner-/Fremd-Beitrag getroffen wird. Die
// „keine Antworten"-Vorbedingung steht im selben Statement (atomar) — Owner-
// Antworten dürfen nicht still per CASCADE mitgelöscht werden, auch nicht, wenn
// eine zwischen Prüfung und Löschen ankommt. Ebenso ein Vorschlag, über den der
// Autor entschieden hat: der Thread ist der Nachweis, woher die Textänderung kam.
// `false` = nicht gefunden, nicht meiner, entschieden ODER hat Antworten (die
// Route unterscheidet per suggestion_state und commentHasReplies).
function deleteReaderComment(commentId, token, readerToken) {
  const r = db.prepare(`
    DELETE FROM share_comments
    WHERE id = ? AND share_token = ? AND reader_token = ? AND is_author = 0
      AND COALESCE(suggestion_state, 'open') = 'open'
      AND NOT EXISTS (SELECT 1 FROM share_comments r WHERE r.parent_id = share_comments.id)
  `).run(commentId, token, readerToken);
  return r.changes > 0;
}

// Leser markiert einen eigenen Root-Thread als erledigt / öffnet ihn wieder.
// Teilt sich die resolved_at-Spalte mit dem Owner-Resolve (eine Wahrheit pro
// Thread); Self-Identität via reader_token, nur eigene Roots (parent_id IS NULL).
function setReaderCommentResolved(commentId, token, readerToken, resolved) {
  const r = db.prepare(`
    UPDATE share_comments
    SET resolved_at = ${resolved ? NOW_ISO_SQL : 'NULL'}
    WHERE id = ? AND share_token = ? AND reader_token = ?
      AND is_author = 0 AND parent_id IS NULL
  `).run(commentId, token, readerToken);
  return r.changes > 0;
}

// Vollständige Kommentare (Root + Antworten, inkl. resolved/author) über die
// Links eines Buchs: die des Erstellers `ownerEmail`, mit `allLinks` (Buch-Owner)
// alle Links des Buchs, auch die von Mitarbeitern. Gleiche Spaltenliste wie listCommentsByToken;
// jede Zeile trägt share_token, damit Reply/Resolve/Delete den richtigen
// Link/Thread treffen. Zusätzlich der Link-Scope (`link_kind`/`link_page_id`),
// damit die Leseansicht-Leiste allgemeine (nicht-verankerte) Kommentare der
// richtigen Seite zuordnen kann (Page-Share → seine Seite). Verankerte
// Kommentare filtert der Client weiterhin per data-bid auf die gerenderte Seite.
function listCommentsByOwnerBook(ownerEmail, bookId, { allLinks = false } = {}) {
  // Zweiter Teil: Word-Rückläufer (review_imports) — gleiche Sichtbarkeit wie
  // Links: der Importeur, mit `allLinks` (Buch-Owner) alle Importe des Buchs.
  return db.prepare(`
    SELECT * FROM (
    SELECT sc.id, sc.share_token, sc.import_id, sc.parent_id, sc.reader_name, sc.reader_token,
           sc.author_email, sc.is_author, u.display_name AS author_display_name,
           sc.body, sc.created_at, sc.edited_at, sc.resolved_at,
           sc.anchor_bid, sc.anchor_quote, sc.anchor_start, sc.anchor_end,
           sc.suggestion_text, sc.suggestion_state, sc.suggestion_kind,
           sl.kind AS link_kind, sl.page_id AS link_page_id,
           (sl.owner_email = @me) AS link_mine, lu.display_name AS link_owner_name,
           NULL AS import_filename
    FROM share_comments sc
    JOIN share_links sl ON sl.token = sc.share_token
    LEFT JOIN app_users u ON u.email = sc.author_email
    LEFT JOIN app_users lu ON lu.email = sl.owner_email
    WHERE (@all OR sl.owner_email = @me) AND sl.book_id = @book AND sl.page_deletion_id IS NULL
    UNION ALL
    SELECT sc.id, sc.share_token, sc.import_id, sc.parent_id, sc.reader_name, sc.reader_token,
           sc.author_email, sc.is_author, u.display_name AS author_display_name,
           sc.body, sc.created_at, sc.edited_at, sc.resolved_at,
           sc.anchor_bid, sc.anchor_quote, sc.anchor_start, sc.anchor_end,
           sc.suggestion_text, sc.suggestion_state, sc.suggestion_kind,
           'import' AS link_kind, NULL AS link_page_id,
           (ri.created_by = @me) AS link_mine, lu.display_name AS link_owner_name,
           ri.filename AS import_filename
    FROM share_comments sc
    JOIN review_imports ri ON ri.id = sc.import_id
    LEFT JOIN app_users u ON u.email = sc.author_email
    LEFT JOIN app_users lu ON lu.email = ri.created_by
    WHERE (@all OR ri.created_by = @me) AND ri.book_id = @book
    ) ORDER BY created_at ASC, id ASC
  `).all({ me: ownerEmail, all: allLinks ? 1 : 0, book: bookId });
}


// Alle offenen Reviewer-Kommentare (Root, nicht erledigt, von Lesern) über alle
// Links eines Buchs. Page-Shares tragen page_id direkt; Chapter/Book-Shares
// verankern via anchor_bid (Page-Auflösung über den Content-Store im Route-Layer,
// die DB kennt die Block→Seite-Zuordnung nicht). Basis für den Pro-Seite-Zähler
// am „Teilen"-Menü.
function openReaderCommentsForBook(ownerEmail, bookId, { allLinks = false } = {}) {
  return db.prepare(`
    SELECT sc.id, sc.anchor_bid, sl.kind, sl.page_id
    FROM share_comments sc
    JOIN share_links sl ON sl.token = sc.share_token
    WHERE sl.book_id = @book AND (@all OR sl.owner_email = @me) AND sl.page_deletion_id IS NULL
      AND sc.parent_id IS NULL
      AND sc.is_author = 0
      AND sc.resolved_at IS NULL
    UNION ALL
    SELECT sc.id, sc.anchor_bid, 'import' AS kind, NULL AS page_id
    FROM share_comments sc
    JOIN review_imports ri ON ri.id = sc.import_id
    WHERE ri.book_id = @book AND (@all OR ri.created_by = @me)
      AND sc.parent_id IS NULL
      AND sc.is_author = 0
      AND sc.resolved_at IS NULL
  `).all({ book: bookId, all: allLinks ? 1 : 0, me: ownerEmail });
}


module.exports = {
  insertComment,
  insertOwnerReply,
  resolveThreadRootId,
  getCommentById,
  setCommentResolved,
  listCommentsByToken,
  updateReaderIdentity,
  editReaderComment,
  deleteComment,
  getReaderComment,
  commentHasReplies,
  listThreadReaderEmails,
  deleteReaderComment,
  setReaderCommentResolved,
  openReaderCommentsForBook,
  listCommentsByOwnerBook,
};
