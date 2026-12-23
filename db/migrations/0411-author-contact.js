'use strict';
// Kontaktdaten für Einreichungen (docs/einreichungen.md «Kontaktdaten»):
// eine Angabe je Konto, über alle Bücher.
//
//   app_users.contact_json — JSON {name, address, email, phone, website},
//   NULL = nie gesetzt. Normalisiert von
//   public/js/shared/author-contact.js#normalizeContact.
module.exports = {
  version: 411,
  up(db) {
    const cols = db.pragma('table_info(app_users)').map(c => c.name);
    if (!cols.includes('contact_json')) {
      db.exec('ALTER TABLE app_users ADD COLUMN contact_json TEXT');
    }
  },
};
