'use strict';
// Blog-Daten je Abschnitt und HubSpot-Erweiterungen (docs/blog-sync/inhalt.md#blog-daten,
// docs/hubspot-sync.md).
//
// page_blog_meta: was ein Blog-Beitrag ausser Text und Titel-Werkstatt traegt —
//   SEO-Titel, Meta-Description, Slug, Tags (JSON-Array der Namen), Beitragsbild
//   (ein Abschnittsbild, `featured_image_id`) samt Alt-Text, und
//   `featured_image_off` (Beitrag bewusst ohne Beitragsbild). Anbieterneutral:
//   WordPress und HubSpot lesen dieselbe Zeile. Leeres Feld = der Push laesst den
//   Wert drueben stehen. Das Beitragsbild faellt mit seinem Bild (SET NULL).
//
// hubspot_connections.default_cta: HubL-CTA, die jeder neu angelegte Post am
//   Ende bekommt. last_pull_at: letzter Delta-Pull. last_stats_at: letzter Abruf
//   der Aufrufzahlen.
// hubspot_page_links.content_hash: Fingerabdruck des zuletzt gesehenen Entwurfs
//   (Text + Blog-Daten) — ein nur bewegter Stempel (Veroeffentlichen) ist so
//   keine Aenderung. preview_key: Vorschau-Schluessel des Posts (Entwurfs-Link
//   ohne HubSpot-Login). views/views_at: Aufrufe seit Veroeffentlichung.
module.exports = {
  version: 401,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS page_blog_meta (
        page_id            INTEGER PRIMARY KEY REFERENCES pages(page_id) ON DELETE CASCADE,
        book_id            INTEGER NOT NULL    REFERENCES books(book_id) ON DELETE CASCADE,
        seo_title          TEXT,
        meta_description   TEXT,
        slug               TEXT,
        tags               TEXT,
        featured_image_id  INTEGER REFERENCES page_images(id) ON DELETE SET NULL,
        featured_image_alt TEXT,
        featured_image_off INTEGER NOT NULL DEFAULT 0 CHECK(featured_image_off IN (0,1)),
        updated_by         TEXT REFERENCES app_users(email) ON DELETE SET NULL,
        updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX IF NOT EXISTS idx_page_blog_meta_book ON page_blog_meta(book_id);
      CREATE INDEX IF NOT EXISTS idx_page_blog_meta_image ON page_blog_meta(featured_image_id);
      CREATE INDEX IF NOT EXISTS idx_page_blog_meta_user ON page_blog_meta(updated_by);
    `);
    const add = (table, col, type) => {
      const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
      if (!cols.has(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    };
    add('hubspot_connections', 'default_cta', 'TEXT');
    add('hubspot_connections', 'last_pull_at', 'TEXT');
    add('hubspot_connections', 'last_stats_at', 'TEXT');
    add('hubspot_page_links', 'content_hash', 'TEXT');
    add('hubspot_page_links', 'preview_key', 'TEXT');
    add('hubspot_page_links', 'views', 'INTEGER');
    add('hubspot_page_links', 'views_at', 'TEXT');
  },
};
