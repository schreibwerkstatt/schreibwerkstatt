'use strict';
// Namens-Autovervollständigung im Notebook-Editor (docs/notebook-editor.md
// «Namens-Autovervollständigung»): persönlicher Schalter je Konto, über alle
// Bücher und Geräte.
//
//   app_users.name_autocomplete — 1 = an, 0 = aus (Default).
module.exports = {
  version: 407,
  up(db) {
    const cols = db.pragma('table_info(app_users)').map(c => c.name);
    if (!cols.includes('name_autocomplete')) {
      db.exec('ALTER TABLE app_users ADD COLUMN name_autocomplete INTEGER NOT NULL DEFAULT 0 CHECK(name_autocomplete IN (0,1))');
    }
  },
};
