'use strict';
// Fensteraufteilung je Konto (Breite von Seitenbaum und Leisten, Höhenteilung, …).
//
//   app_users.layout_json — JSON nach public/js/shared/layout-fields.js;
//   NULL = nichts verstellt, es gelten die CSS-Defaults.
module.exports = {
  version: 442,
  up(db) {
    const cols = db.pragma('table_info(app_users)').map(c => c.name);
    if (!cols.includes('layout_json')) db.exec('ALTER TABLE app_users ADD COLUMN layout_json TEXT');
  },
};
