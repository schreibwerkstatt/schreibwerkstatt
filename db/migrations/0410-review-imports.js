'use strict';
// Word-Rückläufer (docs/word-review.md): eine vom Verlag/Lektorat mit
// Änderungsverfolgung überarbeitete DOCX-Datei wird importiert, jede Änderung
// und jeder Word-Kommentar landet als Zeile in share_comments — dasselbe
// Vorschlagsmodell wie der Share-Link-Review, nur mit anderer Herkunft.
//
// - review_imports: ein Import je Datei und Buch (Herkunft der Zeilen).
// - share_comments: genau eine Herkunft — share_token (Leser eines Links) ODER
//   import_id (Word-Import); `share_token` wird dafür nullable. SQLite kann
//   NOT NULL/CHECK nicht per ALTER ändern → Recreate; alle Spalten und Indexe
//   wandern mit.
// - suggestion_kind: Word ändert auch ganze Absätze. NULL/'replace' = Stelle im
//   Block ersetzen (bisheriges Verhalten), 'insert_after' = neuer Absatz hinter
//   dem Ankerblock, 'delete_block' = Ankerblock entfernen.

module.exports = {
  version: 410,
  fkOff: true,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS review_imports (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id          INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        created_by       TEXT REFERENCES app_users(email) ON DELETE SET NULL,
        filename         TEXT NOT NULL,
        suggestion_count INTEGER NOT NULL DEFAULT 0,
        comment_count    INTEGER NOT NULL DEFAULT 0,
        unmatched_count  INTEGER NOT NULL DEFAULT 0,
        report_json      TEXT,
        created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_review_imports_book ON review_imports(book_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_review_imports_created_by ON review_imports(created_by);

      DROP TABLE IF EXISTS share_comments_new;
      CREATE TABLE share_comments_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        share_token TEXT REFERENCES share_links(token) ON DELETE CASCADE,
        import_id INTEGER REFERENCES review_imports(id) ON DELETE CASCADE,
        reader_name TEXT,
        body TEXT NOT NULL,
        ip_hash TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        parent_id INTEGER REFERENCES share_comments(id) ON DELETE CASCADE,
        anchor_bid TEXT,
        anchor_quote TEXT,
        anchor_start INTEGER,
        anchor_end INTEGER,
        author_email TEXT REFERENCES app_users(email) ON DELETE SET NULL,
        resolved_at TEXT,
        reader_token TEXT,
        reader_email TEXT,
        edited_at TEXT,
        suggestion_text TEXT,
        suggestion_state TEXT CHECK(suggestion_state IS NULL OR suggestion_state IN ('open','accepted','rejected')),
        suggestion_decided_at TEXT,
        suggestion_kind TEXT CHECK(suggestion_kind IS NULL OR suggestion_kind IN ('replace','insert_after','delete_block')),
        CHECK ((share_token IS NULL) <> (import_id IS NULL))
      );
      INSERT INTO share_comments_new (id, share_token, reader_name, body, ip_hash, created_at, parent_id,
          anchor_bid, anchor_quote, anchor_start, anchor_end, author_email, resolved_at, reader_token,
          reader_email, edited_at, suggestion_text, suggestion_state, suggestion_decided_at)
        SELECT id, share_token, reader_name, body, ip_hash, created_at, parent_id,
          anchor_bid, anchor_quote, anchor_start, anchor_end, author_email, resolved_at, reader_token,
          reader_email, edited_at, suggestion_text, suggestion_state, suggestion_decided_at
          FROM share_comments;
      DROP TABLE share_comments;
      ALTER TABLE share_comments_new RENAME TO share_comments;
      CREATE INDEX idx_share_comments_author ON share_comments(author_email);
      CREATE INDEX idx_share_comments_parent ON share_comments(parent_id);
      CREATE INDEX idx_share_comments_token ON share_comments(share_token);
      CREATE INDEX idx_share_comments_import ON share_comments(import_id);
    `);
  },
};
