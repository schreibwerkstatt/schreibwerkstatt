'use strict';
// Word-Rückläufer (docs/word-review.md): ein Import je DOCX-Datei und Buch.
// Die Änderungen und Word-Kommentare selbst sind Zeilen in share_comments mit
// `import_id` — dasselbe Vorschlagsmodell wie der Share-Link-Review, damit die
// zwei Owner-Leisten (Notebook-Leseansicht, Bucheditor) sie ohne zweiten
// Anschluss zeigen, übernehmen und ablehnen. Owner-Aktionen je Kommentar:
// db/share-links.js (Herkunft `{ importId }`).

const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { textClip } = require('../lib/esm-bridge');

function getImport(id) {
  return db.prepare('SELECT * FROM review_imports WHERE id = ?').get(id) || null;
}

/** Importe eines Buchs, neueste zuerst, mit offenem Rest je Import. */
function listImportsForBook(bookId) {
  return db.prepare(`
    SELECT ri.id, ri.book_id, ri.created_by, u.display_name AS created_by_name, ri.filename,
           ri.suggestion_count, ri.comment_count, ri.unmatched_count, ri.report_json, ri.created_at,
           (SELECT COUNT(*) FROM share_comments sc
             WHERE sc.import_id = ri.id AND sc.parent_id IS NULL AND sc.suggestion_state = 'open') AS open_suggestions,
           (SELECT COUNT(*) FROM share_comments sc
             WHERE sc.import_id = ri.id AND sc.parent_id IS NULL AND sc.resolved_at IS NULL) AS open_threads
      FROM review_imports ri
      LEFT JOIN app_users u ON u.email = ri.created_by
     WHERE ri.book_id = ?
     ORDER BY ri.created_at DESC, ri.id DESC
  `).all(bookId);
}

const _insertImport = db.prepare(`
  INSERT INTO review_imports (book_id, created_by, filename, suggestion_count, comment_count, unmatched_count, report_json, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})
`);
const _insertRow = db.prepare(`
  INSERT INTO share_comments
    (import_id, parent_id, reader_name, body, anchor_bid, anchor_quote, anchor_start, anchor_end,
     suggestion_text, suggestion_state, suggestion_kind, created_at, resolved_at)
  VALUES (@importId, @parentId, @readerName, @body, @anchorBid, @anchorQuote, @anchorStart, @anchorEnd,
          @suggestionText, @suggestionState, @suggestionKind, COALESCE(@createdAt, ${NOW_ISO_SQL}),
          CASE WHEN @resolved THEN ${NOW_ISO_SQL} END)
`);

// Wurzel eines Fadens in diesem Buch (Link-Leser oder Rücklauf)?
const _threadExists = db.prepare(`
  SELECT 1 FROM share_comments sc
    LEFT JOIN share_links sl ON sl.token = sc.share_token
    LEFT JOIN review_imports ri ON ri.id = sc.import_id
   WHERE sc.id = ? AND sc.parent_id IS NULL AND (sl.book_id = ? OR ri.book_id = ?)
`);

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
// Word-Datum (`w:date`, meist ohne Millisekunden) → ISO+Z wie alle *_at-Spalten;
// alles andere fällt auf «jetzt».
function _iso(v) {
  if (!v || !ISO_RE.test(String(v))) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Legt den Import samt aller Zeilen in einer Transaktion an.
 * @param {{ bookId, createdBy, filename, report, suggestions: object[], comments: object[] }} p
 *   suggestion: { author, date, bid, quote, start, end, text, kind }
 *   comment:    { author, date, bid, quote, start, end, body, done?, replies: [{ author, date, body }] }
 *               done: in Word erledigt (w15:done) → angelegt mit resolved_at.
 *   replies:    neue Antworten an schon vorhandenen Fäden { parentId, author, date, body } —
 *               Herkunft ist dieser Import (Entfernen nimmt sie mit). Der Abgleich lief
 *               vor der Transaktion: ist der Faden inzwischen weg, wird seine erste
 *               Antwort ein eigener Kommentar und steht im Bericht (`orphaned`).
 * @returns {{ importId, suggestions, comments, replies, orphaned, unmatched, report }}
 */
const createImport = db.transaction(({ bookId, createdBy, filename, report = null, suggestions = [], comments = [], replies = [], unmatched = 0 }) => {
  const orphans = new Map(); // verschwundener Faden → [Antworten]
  for (const r of replies) {
    if (_threadExists.get(r.parentId, bookId, bookId)) continue;
    if (!orphans.has(r.parentId)) orphans.set(r.parentId, []);
    orphans.get(r.parentId).push(r);
  }
  const attached = replies.filter(r => !orphans.has(r.parentId));
  if (orphans.size) {
    const heads = [...orphans.values()].map(([head, ...rest]) => ({ ...head, bid: null, replies: rest }));
    comments = [...comments, ...heads];
    report = [...(report || []), ...heads.map(h => ({ kind: 'comment', text: textClip().clipText(h.body, 160), author: h.author }))];
    unmatched += heads.length;
  }
  const info = _insertImport.run(bookId, createdBy, filename, suggestions.length, comments.length, unmatched,
    report ? JSON.stringify(report) : null);
  const importId = Number(info.lastInsertRowid);
  const base = { importId, parentId: null, anchorStart: null, anchorEnd: null, resolved: 0 };
  for (const s of suggestions) {
    _insertRow.run({
      ...base, readerName: s.author || null, body: s.body || '', anchorBid: s.bid, anchorQuote: s.quote,
      anchorStart: s.start ?? null, anchorEnd: s.end ?? null,
      suggestionText: s.text ?? '', suggestionState: 'open', suggestionKind: s.kind || 'replace', createdAt: _iso(s.date),
    });
  }
  for (const c of comments) {
    const root = _insertRow.run({
      ...base, readerName: c.author || null, body: c.body || '', anchorBid: c.bid || null, anchorQuote: c.bid ? (c.quote || null) : null,
      anchorStart: c.start ?? null, anchorEnd: c.end ?? null,
      suggestionText: null, suggestionState: null, suggestionKind: null, createdAt: _iso(c.date), resolved: c.done ? 1 : 0,
    });
    for (const r of c.replies || []) {
      _insertRow.run({
        ...base, parentId: Number(root.lastInsertRowid), readerName: r.author || null, body: r.body || '',
        anchorBid: null, anchorQuote: null, suggestionText: null, suggestionState: null, suggestionKind: null, createdAt: _iso(r.date),
      });
    }
  }
  for (const r of attached) {
    _insertRow.run({
      ...base, parentId: r.parentId, readerName: r.author || null, body: r.body || '',
      anchorBid: null, anchorQuote: null, suggestionText: null, suggestionState: null, suggestionKind: null, createdAt: _iso(r.date),
    });
  }
  return { importId, suggestions: suggestions.length, comments: comments.length, replies: attached.length, orphaned: orphans.size, unmatched, report };
});

function deleteImport(id, bookId) {
  return db.prepare('DELETE FROM review_imports WHERE id = ? AND book_id = ?').run(id, bookId).changes > 0;
}

/** Offene Vorschläge eines Imports (für «alle annehmen»), in Anlage-Reihenfolge. */
function openSuggestionsOfImport(importId) {
  return db.prepare(`
    SELECT id, anchor_bid, anchor_quote, anchor_start, anchor_end, suggestion_text, suggestion_kind
      FROM share_comments
     WHERE import_id = ? AND parent_id IS NULL AND suggestion_state = 'open'
     ORDER BY id
  `).all(importId);
}

/**
 * Offene Vorschläge und Kommentare (Wurzeln) eines Buchs — Link-Leser und
 * Word-Rückläufer — für den DOCX-Export mit Änderungsverfolgung. Antworten
 * hängen als `replies` an ihrer Wurzel. Sichtbarkeit wie die Leisten.
 */
function openThreadsForExport(ownerEmail, bookId, { allLinks = false } = {}) {
  const rows = db.prepare(`
    SELECT sc.id, sc.parent_id, sc.reader_name, sc.author_email, sc.is_author, u.display_name AS author_display_name,
           sc.body, sc.created_at, sc.resolved_at, sc.anchor_bid, sc.anchor_quote, sc.anchor_start, sc.anchor_end,
           sc.suggestion_text, sc.suggestion_state, sc.suggestion_kind
      FROM share_comments sc
      LEFT JOIN share_links sl ON sl.token = sc.share_token
      LEFT JOIN review_imports ri ON ri.id = sc.import_id
      LEFT JOIN app_users u ON u.email = sc.author_email
     WHERE (sl.book_id = @book AND sl.page_deletion_id IS NULL AND (@all OR sl.owner_email = @me))
        OR (ri.book_id = @book AND (@all OR ri.created_by = @me))
     ORDER BY sc.created_at, sc.id
  `).all({ book: bookId, all: allLinks ? 1 : 0, me: ownerEmail });
  const roots = new Map();
  for (const r of rows) if (!r.parent_id) roots.set(r.id, { ...r, replies: [] });
  for (const r of rows) if (r.parent_id && roots.has(r.parent_id)) roots.get(r.parent_id).replies.push(r);
  return [...roots.values()].filter(r => r.anchor_bid && !r.resolved_at
    && (r.suggestion_text == null || r.suggestion_state === 'open'));
}

module.exports = {
  getImport, listImportsForBook, createImport, deleteImport, openSuggestionsOfImport, openThreadsForExport,
};
