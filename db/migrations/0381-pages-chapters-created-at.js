'use strict';
// pages/chapters: Erstellungszeitpunkt `created_at` (Sortierung «Zuletzt
// erstellt» der Volltextsuche, lib/search/sort.js).
//
// SQLite erlaubt bei ALTER TABLE ADD COLUMN keinen nicht-konstanten Default —
// die Spalte bleibt darum ohne Default; jeder Anlegepfad im Content-Store setzt
// sie explizit (lib/content-store/backends/localdb.js#createPage/createChapter,
// localdb-split.js#splitPage).
//
// Bestand: der wahre Zeitpunkt ist nicht bekannt. Bester Schaetzwert ist der
// frueheste bekannte Stand — die aelteste Revision (die Retention haelt die
// aelteste je Jahr) oder sonst `updated_at`. Ein Kapitel ist spaetestens so alt
// wie sein aeltester Abschnitt.

module.exports = {
  version: 381,
  up(db) {
    db.exec(`
      ALTER TABLE pages ADD COLUMN created_at TEXT;
      ALTER TABLE chapters ADD COLUMN created_at TEXT;
      UPDATE pages SET created_at = (
        SELECT MIN(t) FROM (
          SELECT MIN(r.created_at) AS t FROM page_revisions r WHERE r.page_id = pages.page_id
          UNION ALL SELECT pages.updated_at
        )
      );
      UPDATE chapters SET created_at = (
        SELECT MIN(t) FROM (
          SELECT MIN(p.created_at) AS t FROM pages p WHERE p.chapter_id = chapters.chapter_id
          UNION ALL SELECT chapters.updated_at
        )
      );
    `);
  },
};
