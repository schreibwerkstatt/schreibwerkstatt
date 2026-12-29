'use strict';
// Ein Welt-Fakt kennt alle Abschnitte, die ihn belegen (docs/komplett.md «Fakten am
// Abschnitt»). Die Einzelspalte world_facts.page_id geht in der Brücke auf: mit nur einem
// Abschnitt löschte der Delta-Lauf eine Aussage, die ein anderer noch belegte.
module.exports = {
  version: 429,
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS world_fact_pages (
        fact_id INTEGER NOT NULL REFERENCES world_facts(id) ON DELETE CASCADE,
        page_id INTEGER NOT NULL REFERENCES pages(page_id) ON DELETE CASCADE,
        PRIMARY KEY (fact_id, page_id)
      )
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_world_fact_pages_page ON world_fact_pages(page_id)');
    const cols = new Set(db.prepare('PRAGMA table_info(world_facts)').all().map(c => c.name));
    if (!cols.has('page_id')) return;
    db.exec('INSERT OR IGNORE INTO world_fact_pages (fact_id, page_id) SELECT id, page_id FROM world_facts WHERE page_id IS NOT NULL');
    db.exec('DROP INDEX IF EXISTS idx_world_facts_page');
    db.exec('ALTER TABLE world_facts DROP COLUMN page_id');
  },
};
