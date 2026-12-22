'use strict';
// Name aus Fliesstext oder Register → Person oder Koerperschaft. Die Erkennung
// ist das eine Original public/js/sources/corporate-name.js (synchron per
// require()); die Zerlegung einer Person bleibt lib/bib-parse.js#parsePersonName.
// Jeder Pfad, der einen „Vorname Nachname"-String zur Person macht
// (lib/source-werk.js, lib/source-lookup.js), geht hierueber.

const { isCorporateName } = require('../public/js/sources/corporate-name.js');
const { parsePersonName } = require('./bib-parse');

/** Klarname → `{family, given}` bzw. `{literal}` fuer Organisationen; null bei leer. */
function parseNaturalName(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (isCorporateName(s)) return { literal: s };
  return parsePersonName(s, { natural: true });
}

module.exports = { isCorporateName, parseNaturalName };
