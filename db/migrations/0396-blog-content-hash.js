'use strict';
// WordPress-Sync: Hash des zuletzt gesehenen Remote-Inhalts am Link
// (lib/blog-merge.js#wpContentHash: content.raw + Titel + Auszug). Bewegt sich
// drueben nur `modified_gmt` (Veroeffentlichen, Statuswechsel), ist der Hash
// gleich — Pull und Push-Vorabpruefung melden dann keinen Konflikt.
// NULL = unbekannt (Altbestand), dann gilt der Stempel allein.
//
//   blog_page_links.wp_content_hash
//   blog_link_tombstones.wp_content_hash — reist beim Wiederherstellen mit
module.exports = {
  version: 396,
  up(db) {
    for (const table of ['blog_page_links', 'blog_link_tombstones']) {
      const cols = db.pragma(`table_info(${table})`).map(c => c.name);
      if (!cols.includes('wp_content_hash')) db.exec(`ALTER TABLE ${table} ADD COLUMN wp_content_hash TEXT`);
    }
  },
};
