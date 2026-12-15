'use strict';
// Volltext-Index um Plot-Beats erweitert (lib/search.js, Art `beat`): bestehende
// Beats kommen beim nächsten Boot über den Gesamt-Reindex hinein
// (search_meta.reindex_required → server.js#reindexIfNeeded). Schema unverändert.
module.exports = {
  version: 390,
  up(db) {
    db.prepare(`
      INSERT INTO search_meta (key, value, updated_at)
      VALUES ('reindex_required', '1', strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run();
  },
};
