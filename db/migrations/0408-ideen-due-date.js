'use strict';
// Optionales Fälligkeitsdatum einer Idee/Pendenz: ein Kalendertag (YYYY-MM-DD),
// keine Uhrzeit — «bis Freitag» ist eine Kalenderangabe, kein Zeitpunkt, und
// darf nicht mit der Zeitzone kippen. NULL = ohne Termin (der Normalfall).
// Der CHECK hält nur die Form; ob der Tag existiert, prüft der Server
// (lib/iso-day.js#isValidIsoDay).
module.exports = {
  version: 408,
  up(db) {
    db.exec(`ALTER TABLE ideen ADD COLUMN due_date TEXT
      CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')`);
  },
};
