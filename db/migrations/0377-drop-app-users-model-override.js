'use strict';
// app_users.model_override entfernen: nie beschrieben, nur noch gelesen und im
// GET /me/settings durchgereicht. Pro-User-Modelle laufen über KI-Profile
// (app_users.ai_profile_id, lib/ai/CLAUDE.md).
module.exports = {
  version: 377,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(app_users)').all().map(c => c.name));
    if (cols.has('model_override')) db.exec('ALTER TABLE app_users DROP COLUMN model_override');
  },
};
