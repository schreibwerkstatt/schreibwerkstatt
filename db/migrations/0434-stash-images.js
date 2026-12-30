'use strict';
// Die Ablage besitzt ihre Bilder selbst (docs/ablage.md): eine Zeile in `page_images`
// gehört entweder einem Abschnitt (`page_id`) oder einer abgelegten Passage
// (`stash_id`), nie beiden. Vorher zeigte die Passage auf das Bild des
// Herkunfts-Abschnitts und verlor es, sobald dieser gelöscht wurde (CASCADE).
//
// Bestehende Passagen bekommen ihre Kopien hier: jedes noch vorhandene Bild aus
// demselben Buch, das HTML zeigt danach auf die Kopie.
const REF_RE = /\/content\/page-image\/(\d+)/g;

function backfill(db) {
  const rows = db.prepare("SELECT id, book_id, html FROM book_stash WHERE html LIKE '%/content/page-image/%'").all();
  const copy = db.prepare(`
    INSERT INTO page_images (stash_id, mime, width, height, size, image, created_at)
    SELECT @stash, pi.mime, pi.width, pi.height, pi.size, pi.image, strftime('%Y-%m-%dT%H:%M:%fZ','now')
    FROM page_images pi JOIN pages p ON p.page_id = pi.page_id
    WHERE pi.id = @id AND p.book_id = @book`);
  const upd = db.prepare('UPDATE book_stash SET html = ? WHERE id = ?');
  for (const r of rows) {
    const map = new Map();
    for (const m of r.html.matchAll(REF_RE)) {
      if (map.has(m[1])) continue;
      const res = copy.run({ stash: r.id, id: Number(m[1]), book: r.book_id });
      map.set(m[1], res.changes ? String(res.lastInsertRowid) : m[1]);
    }
    upd.run(r.html.replace(REF_RE, (_, id) => `/content/page-image/${map.get(id)}`), r.id);
  }
}

module.exports = {
  version: 434,
  fkOff: true,
  up(db) {
    // Zähler mitnehmen: eine Bild-ID wird nie ein zweites Mal vergeben (Browser
    // cachen das Bild einer ID dauerhaft, alte Texte verweisen weiter darauf).
    const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'page_images'").get()?.seq ?? 0;
    db.exec(`
      DROP TABLE IF EXISTS page_images_new;
      CREATE TABLE page_images_new (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        page_id     INTEGER REFERENCES pages(page_id) ON DELETE CASCADE,
        stash_id    INTEGER REFERENCES book_stash(id) ON DELETE CASCADE,
        mime        TEXT    NOT NULL DEFAULT 'image/jpeg',
        width       INTEGER,
        height      INTEGER,
        size        INTEGER NOT NULL DEFAULT 0,
        image       BLOB    NOT NULL,
        created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        CHECK ((page_id IS NULL) <> (stash_id IS NULL))
      );
      INSERT INTO page_images_new (id, page_id, mime, width, height, size, image, created_at)
        SELECT id, page_id, mime, width, height, size, image, created_at FROM page_images;
      DROP TABLE page_images;
      ALTER TABLE page_images_new RENAME TO page_images;
      CREATE INDEX IF NOT EXISTS idx_page_images_page ON page_images(page_id);
      CREATE INDEX IF NOT EXISTS idx_page_images_stash ON page_images(stash_id);
    `);
    db.prepare("DELETE FROM sqlite_sequence WHERE name IN ('page_images', 'page_images_new')").run();
    db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('page_images', ?)").run(seq);
    backfill(db);
  },
};
