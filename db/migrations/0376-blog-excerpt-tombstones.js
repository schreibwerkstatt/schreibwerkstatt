'use strict';
// WordPress-Sync (docs/blog-sync.md):
//
// blog_page_links.excerpt_from_app: 1 = der letzte Push hat den Auszug (Excerpt)
//   aus dem Teaser der App gesetzt. Nur dann leert ein Push mit leerem Teaser den
//   Auszug in WordPress — ein in WordPress gepflegter Auszug bleibt unangetastet.
//
// blog_link_tombstones: der Link eines Abschnitts, dessen Beitrag drueben geloescht
//   oder im Papierkorb ist. Wird der Beitrag wiederhergestellt, knuepfen Push und
//   Pull den Abschnitt wieder an (statt einen zweiten Beitrag bzw. eine zweite Seite
//   anzulegen). Ein Grabstein je Abschnitt; CASCADE beidseitig — ohne Abschnitt oder
//   Verbindung hat er keine Bedeutung.
module.exports = {
  version: 376,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(blog_page_links)').all().map(c => c.name));
    if (!cols.has('excerpt_from_app')) {
      db.exec('ALTER TABLE blog_page_links ADD COLUMN excerpt_from_app INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS blog_link_tombstones (
        page_id          INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
        blog_id          INTEGER NOT NULL REFERENCES blog_connections(id) ON DELETE CASCADE,
        wp_post_id       INTEGER NOT NULL,
        wp_modified_at   TEXT    NOT NULL,
        last_pulled_at   TEXT,
        last_pushed_at   TEXT,
        excerpt_from_app INTEGER NOT NULL DEFAULT 0,
        removed_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        UNIQUE(blog_id, wp_post_id)
      );
      CREATE INDEX IF NOT EXISTS idx_blog_link_tombstones_blog ON blog_link_tombstones(blog_id);
    `);
  },
};
