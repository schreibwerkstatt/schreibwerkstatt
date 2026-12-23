'use strict';
// Eigennamen eines Buchs aus der DB. Die Regel (was ein Name ist, was eine
// Beschreibung) liegt in public/js/shared/proper-names.js; hier nur das Laden.

const { db } = require('../db/connection');
const { properNames, PLACE_TYPES } = require('../public/js/shared/proper-names.js');

// Quelle aus der DB: alle Konten (Figuren/Orte sind pro Konto kopiert, der Text
// ist geteilt), ohne als veraltet markierte Einträge.
const _stmtFigures = db.prepare('SELECT name, kurzname FROM figures WHERE book_id = ? AND COALESCE(stale, 0) = 0');
const _stmtLocations = db.prepare('SELECT name, typ FROM locations WHERE book_id = ? AND COALESCE(stale, 0) = 0');
function loadBookProperNames(bookId) {
  return properNames({ figures: _stmtFigures.all(bookId), locations: _stmtLocations.all(bookId) });
}

module.exports = { properNames, loadBookProperNames, PLACE_TYPES };
