'use strict';
// Live-Stilmarkierungen im Notebook-Editor (docs/notebook-editor.md
// «Stilmarkierungen»): persönliche Einstellung je Konto, über alle Bücher und
// Geräte.
//
//   app_users.style_marks — JSON {enabled, cats, sentenceMax, repWindow, …},
//   NULL = nie gesetzt (Default: aus). Normalisiert von
//   public/js/shared/style-analysis.js#normalizeStyleMarkPrefs.
module.exports = {
  version: 409,
  up(db) {
    const cols = db.pragma('table_info(app_users)').map(c => c.name);
    if (!cols.includes('style_marks')) {
      db.exec('ALTER TABLE app_users ADD COLUMN style_marks TEXT');
    }
  },
};
