'use strict';
// Kontaktdaten, die die Unterlagen eines Buchs tragen (Briefkopf des
// Anschreibens, Kontaktblock des Exposés, Titelseite von Leseprobe und
// Manuskript im Word): die des Buch-Owners — nicht die des Kontos, das gerade
// herunterlädt. Lädt ein Mitarbeiter das Paket, geht es trotzdem im Namen der
// Autorin hinaus. Der Name im Block ist der bürgerliche aus den Kontaktdaten;
// fehlt er, springt der Autorname aus book_publication ein (contactLines /
// fallbackName in public/js/shared/author-contact.js). Doku:
// docs/einreichungen.md#kontaktdaten.

const { contactOf } = require('../db/app-users');
const { getOwnerEmail } = require('../db/book-access');

/** Normalisierte Kontaktdaten des Buch-Owners (alle Felder leer, wenn keiner
 *  gepflegt oder kein Owner auflösbar ist). */
function bookContact(bookId) {
  return contactOf(getOwnerEmail(bookId));
}

module.exports = { bookContact };
