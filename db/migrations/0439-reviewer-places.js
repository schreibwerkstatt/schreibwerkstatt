'use strict';
// share_link_reviewers: wo ein Reviewer steht (docs/share-link.md → „Lesestand").
//   pos_*  = zuletzt gelesene Stelle, vom Reader laufend gemeldet
//   mark_* = eigener Marker «Bis hier geprüft», nur vom Reviewer gesetzt
// Spalten statt eigener Tabelle: je Reviewer höchstens eine Stelle jeder Art, und
// die Zeile reist so mit dem Link ins Buch-Bundle (db/book-migration-data/werk.js).
const COLS = {
  pos_bid: 'TEXT',
  pos_off: 'REAL',
  pos_pct: 'INTEGER',
  pos_chapter_id: 'INTEGER REFERENCES chapters(chapter_id) ON DELETE SET NULL',
  pos_at: 'TEXT',
  mark_bid: 'TEXT',
  mark_pct: 'INTEGER',
  mark_chapter_id: 'INTEGER REFERENCES chapters(chapter_id) ON DELETE SET NULL',
  mark_at: 'TEXT',
};
module.exports = {
  version: 439,
  up(db) {
    const have = new Set(db.prepare('PRAGMA table_info(share_link_reviewers)').all().map(c => c.name));
    for (const [name, type] of Object.entries(COLS)) {
      if (!have.has(name)) db.exec(`ALTER TABLE share_link_reviewers ADD COLUMN ${name} ${type}`);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_share_link_reviewers_pos_chapter ON share_link_reviewers(pos_chapter_id);
      CREATE INDEX IF NOT EXISTS idx_share_link_reviewers_mark_chapter ON share_link_reviewers(mark_chapter_id);
    `);
  },
};
