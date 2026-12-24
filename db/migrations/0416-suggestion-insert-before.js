'use strict';
// Word-Rücklauf (docs/word-review.md): neue Vorschlagsart 'insert_before' —
// ein in Word direkt nach einem Kapitel-/Abschnittstitel eingefügter Absatz
// wird vor dem nächsten zugeordneten Block verankert. SQLite kann den CHECK auf
// share_comments.suggestion_kind nicht per ALTER ändern → Recreate (Muster
// 0410); alle Spalten und Indexe wandern mit.

module.exports = {
  version: 416,
  fkOff: true,
  up(db) {
    db.exec(`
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
        suggestion_kind TEXT CHECK(suggestion_kind IS NULL OR suggestion_kind IN ('replace','insert_after','insert_before','delete_block')),
        CHECK ((share_token IS NULL) <> (import_id IS NULL))
      );
      INSERT INTO share_comments_new (id, share_token, import_id, reader_name, body, ip_hash, created_at, parent_id,
          anchor_bid, anchor_quote, anchor_start, anchor_end, author_email, resolved_at, reader_token,
          reader_email, edited_at, suggestion_text, suggestion_state, suggestion_decided_at, suggestion_kind)
        SELECT id, share_token, import_id, reader_name, body, ip_hash, created_at, parent_id,
          anchor_bid, anchor_quote, anchor_start, anchor_end, author_email, resolved_at, reader_token,
          reader_email, edited_at, suggestion_text, suggestion_state, suggestion_decided_at, suggestion_kind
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
