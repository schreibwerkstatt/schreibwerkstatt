'use strict';
// Umschlag-Rücken buchweit: die Innenteil-Seitenzahl (treibt Rückenbreite und
// KDP-Bundsteg) und der Rückentitel gehören zum Buch, nicht zum PDF-Profil —
// ein Profil gilt für alle Bücher eines Users, Buch B bekam sonst den Rücken
// von Buch A.
//
// interior_page_count schreibt der PDF-Export-Job nach einem vollständigen
// Innenteil-Export des Live-Buchs (routes/jobs/pdf-export.js); von Hand
// setzbar im Umschlag-Reiter. NULL = noch nie gezählt.
// spine_text: leer = Buchtitel. Keine Übernahme der alten Profilwerte — sie
// waren pro User und je nach zuletzt exportiertem Buch falsch.
module.exports = {
  version: 394,
  up(db) {
    db.exec('ALTER TABLE book_publication ADD COLUMN interior_page_count INTEGER');
    db.exec('ALTER TABLE book_publication ADD COLUMN spine_text TEXT');
  },
};
