'use strict';
// Grundlage des Delta-Laufs der Komplettanalyse (docs/komplett.md «Textstand je Abschnitt»):
//
// komplett_page_state: welcher Text eines Abschnitts zuletzt in den Katalog eines Users
//   eingegangen ist. `text_hash` = '' heisst: gelesen, aber nie vollständig ausgewertet.
// world_facts.page_id: der Abschnitt, an dem ein Fakt belegt ist (wie figure_scenes und
//   figure_events). Bestand über den Abschnittsnamen aufgelöst, nur wo er eindeutig ist.

// Eingefroren wie write-helpers.js#normPageRef am Tag der Migration.
function norm(v) {
  return String(v ?? '')
    .normalize('NFKC')
    .replace(/^#{1,6}\s+/, '')
    .replace(/[’‘‚‛`´]/g, "'")
    .replace(/[“”„‟«»‹›]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

module.exports = {
  version: 428,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS komplett_page_state (
        page_id     INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
        user_email  TEXT    NOT NULL REFERENCES app_users(email) ON DELETE CASCADE,
        text_hash   TEXT    NOT NULL,
        analysed_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        PRIMARY KEY (page_id, user_email)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_komplett_page_state_user ON komplett_page_state(user_email)');

    const cols = new Set(db.prepare('PRAGMA table_info(world_facts)').all().map(c => c.name));
    if (!cols.has('page_id')) {
      db.exec('ALTER TABLE world_facts ADD COLUMN page_id INTEGER REFERENCES pages(page_id) ON DELETE SET NULL');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_world_facts_page ON world_facts(page_id)');

    const facts = db.prepare(`SELECT id, book_id, seite_label FROM world_facts
      WHERE page_id IS NULL AND seite_label IS NOT NULL AND seite_label <> '' ORDER BY book_id`).all();
    const selPages = db.prepare('SELECT page_id, page_name FROM pages WHERE book_id = ?');
    const upd = db.prepare('UPDATE world_facts SET page_id = ? WHERE id = ?');
    let book = null, byName = null;
    for (const f of facts) {
      if (f.book_id !== book) {
        book = f.book_id;
        byName = new Map();
        for (const p of selPages.all(book)) {
          const k = norm(p.page_name);
          if (k) byName.set(k, byName.has(k) ? null : p.page_id);
        }
      }
      const id = byName.get(norm(f.seite_label));
      if (id != null) upd.run(id, f.id);
    }
  },
};
