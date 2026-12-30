'use strict';
// Leser-Links überleben das Löschen ihres Abschnitts und ihres Kontos
// (docs/share-link.md «Löschen des Abschnitts»).
//
// - share_links.page_deletion_id: ein Link auf einen gelöschten Abschnitt hängt
//   am Papierkorb-Eintrag statt mitzufallen und kommt beim Wiederherstellen mit
//   Kommentaren, Reviewern und Statistik zurück. CASCADE: verschwindet der
//   Papierkorb-Eintrag, ist auch der Link endgültig weg. Der CHECK auf das Ziel
//   ändert sich, darum Recreate.
// - share_comments.is_author: ob der Autor geschrieben hat, stand bisher nur in
//   `author_email`; mit dem Löschen des Kontos (SET NULL) würde seine Antwort zum
//   Leser-Kommentar.

module.exports = {
  version: 437,
  fkOff: true,
  up(db) {
    db.exec(`
      DROP TABLE IF EXISTS share_links_new;
      CREATE TABLE share_links_new (
        token TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('page','chapter','book')),
        page_id INTEGER REFERENCES pages(page_id) ON DELETE CASCADE,
        chapter_id INTEGER REFERENCES chapters(chapter_id) ON DELETE CASCADE,
        book_id INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        owner_email TEXT NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        intro TEXT,
        expires_at TEXT,
        revoked_at TEXT,
        view_count INTEGER NOT NULL DEFAULT 0,
        owner_last_seen_at TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        show_toc INTEGER NOT NULL DEFAULT 0,
        show_promo INTEGER NOT NULL DEFAULT 1,
        mode TEXT NOT NULL DEFAULT 'leser' CHECK(mode IN ('leser','review')),
        page_deletion_id INTEGER REFERENCES page_deletions(id) ON DELETE CASCADE,
        CHECK (
          (kind='page'    AND (page_id IS NULL) <> (page_deletion_id IS NULL) AND chapter_id IS NULL) OR
          (kind='chapter' AND chapter_id IS NOT NULL AND page_id IS NULL AND page_deletion_id IS NULL) OR
          (kind='book'    AND page_id IS NULL AND chapter_id IS NULL AND page_deletion_id IS NULL)
        )
      );
      INSERT INTO share_links_new (token, kind, page_id, chapter_id, book_id, owner_email, intro, expires_at,
          revoked_at, view_count, owner_last_seen_at, created_at, show_toc, show_promo, mode)
        SELECT token, kind, page_id, chapter_id, book_id, owner_email, intro, expires_at,
          revoked_at, view_count, owner_last_seen_at, created_at, show_toc, show_promo, mode
          FROM share_links;
      DROP TABLE share_links;
      ALTER TABLE share_links_new RENAME TO share_links;
      CREATE INDEX idx_share_links_book ON share_links(book_id);
      CREATE INDEX idx_share_links_chapter ON share_links(chapter_id);
      CREATE INDEX idx_share_links_owner ON share_links(owner_email);
      CREATE INDEX idx_share_links_page ON share_links(page_id);
      CREATE INDEX idx_share_links_deletion ON share_links(page_deletion_id);

      ALTER TABLE share_comments ADD COLUMN is_author INTEGER NOT NULL DEFAULT 0 CHECK(is_author IN (0, 1));
      UPDATE share_comments SET is_author = 1 WHERE author_email IS NOT NULL;
    `);
  },
};
