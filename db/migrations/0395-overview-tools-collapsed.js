'use strict';
// Werkzeug-Kachel der Buch-Übersicht (public/partials/bookoverview-tools.html):
// eingeklappt oder offen, persönlich je Konto, über alle Bücher und Geräte.
//
//   app_users.overview_tools_collapsed — 1 = eingeklappt, 0 = offen (Default).
module.exports = {
  version: 395,
  up(db) {
    const cols = db.pragma('table_info(app_users)').map(c => c.name);
    if (!cols.includes('overview_tools_collapsed')) {
      db.exec('ALTER TABLE app_users ADD COLUMN overview_tools_collapsed INTEGER NOT NULL DEFAULT 0 CHECK(overview_tools_collapsed IN (0,1))');
    }
  },
};
