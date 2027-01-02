'use strict';
// Innenleben der Figuren aus dem Buchtext (Job `figur-innenleben`), abgeleiteter Index:
//   figure_inner_facts  — Muster unter Druck und Wissensstand, je mit wörtlichem Beleg.
//                         page_id = ab wann es gilt, bis_page_id = ab wann nicht mehr
//                         (Irrtum aufgeklärt, Geheimnis enthüllt).
//   figure_views        — gerichtete Sicht: wie `figure_id` zu `other_id` steht.
//   figure_view_steps   — Verlauf dieser Sicht über das Buch.
//   figure_inner_scans  — Kopf des letzten Laufs je Buch und User.
module.exports = {
  version: 443,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS figure_inner_facts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        figure_id   INTEGER NOT NULL REFERENCES figures(id) ON DELETE CASCADE,
        book_id     INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        art         TEXT NOT NULL CHECK (art IN ('abwehr','ausloeser','scham','koerpersprache','weiss','irrtum','geheimnis','selbsttaeuschung')),
        text        TEXT NOT NULL,
        zitat       TEXT NOT NULL,
        page_id     INTEGER REFERENCES pages(page_id) ON DELETE SET NULL,
        bis_page_id INTEGER REFERENCES pages(page_id) ON DELETE SET NULL,
        sort_order  INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_figure_inner_facts_fig  ON figure_inner_facts(figure_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_figure_inner_facts_book ON figure_inner_facts(book_id);
      CREATE INDEX IF NOT EXISTS idx_figure_inner_facts_page ON figure_inner_facts(page_id);
      CREATE INDEX IF NOT EXISTS idx_figure_inner_facts_bis  ON figure_inner_facts(bis_page_id);

      CREATE TABLE IF NOT EXISTS figure_views (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        figure_id  INTEGER NOT NULL REFERENCES figures(id) ON DELETE CASCADE,
        other_id   INTEGER NOT NULL REFERENCES figures(id) ON DELETE CASCADE,
        book_id    INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        naehe      INTEGER CHECK (naehe BETWEEN -2 AND 2),
        sicht      TEXT NOT NULL,
        UNIQUE (figure_id, other_id)
      );
      CREATE INDEX IF NOT EXISTS idx_figure_views_other ON figure_views(other_id);
      CREATE INDEX IF NOT EXISTS idx_figure_views_book  ON figure_views(book_id);

      CREATE TABLE IF NOT EXISTS figure_view_steps (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        view_id    INTEGER NOT NULL REFERENCES figure_views(id) ON DELETE CASCADE,
        page_id    INTEGER REFERENCES pages(page_id) ON DELETE SET NULL,
        naehe      INTEGER CHECK (naehe BETWEEN -2 AND 2),
        was        TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_figure_view_steps_view ON figure_view_steps(view_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_figure_view_steps_page ON figure_view_steps(page_id);

      CREATE TABLE IF NOT EXISTS figure_inner_scans (
        book_id       INTEGER NOT NULL REFERENCES books(book_id) ON DELETE CASCADE,
        user_email    TEXT NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        scanned_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        model         TEXT,
        figuren_total INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (book_id, user_email)
      );
      CREATE INDEX IF NOT EXISTS idx_figure_inner_scans_user_email ON figure_inner_scans(user_email);
    `);
  },
};
