'use strict';
// Sprache der Person ohne Konto: Zugangsanfrage (aus dem Anmeldeformular) und
// Einladung (von der Anfrage geerbt bzw. Sprache des Einladenden). Bestimmt die
// Sprache der Mails an diese Person (Freigabe, Ablehnung, Einladung,
// Erinnerung) und ist die Startsprache des Kontos, das die Einladung anlegt.
// Bestehende Zeilen bleiben 'de' — das war ihre bisherige Mailsprache.
module.exports = {
  version: 389,
  up(db) {
    db.exec(`ALTER TABLE registration_requests ADD COLUMN language TEXT NOT NULL DEFAULT 'de' CHECK(language IN ('de','en'))`);
    db.exec(`ALTER TABLE user_invites ADD COLUMN language TEXT NOT NULL DEFAULT 'de' CHECK(language IN ('de','en'))`);
  },
};
