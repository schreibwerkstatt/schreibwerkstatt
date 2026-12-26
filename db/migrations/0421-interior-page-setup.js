'use strict';
// Herkunft der gezählten Innenteil-Seitenzahl: Fingerabdruck der umbruch-
// relevanten Profil-Einstellungen (lib/pdf-page-setup.js). Die Seitenzahl gehört
// zum Buch, gezählt wird sie aber mit einem Profil — ein Umschlag mit anderem
// Format oder anderer Schrift bekäme sonst still die falsche Rückenbreite.
// NULL = von Hand gesetzt oder vor dieser Spalte gezählt: keine Aussage.
module.exports = {
  version: 421,
  up(db) {
    db.exec('ALTER TABLE book_publication ADD COLUMN interior_page_setup TEXT');
  },
};
