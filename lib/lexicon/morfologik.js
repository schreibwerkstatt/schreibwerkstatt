'use strict';
// Morfologik-Leser (Formenlexikon von LanguageTool). Das eine Original liegt in
// public/js/shared/morfologik.js (auch der Browser liest das Lexikon); hier nur
// das Laden der Datei.

const fs = require('fs');
const { Fsa, makeLookup } = require('../../public/js/shared/morfologik.js');

function loadDictionary(file) {
  return makeLookup(new Fsa(fs.readFileSync(file)));
}

module.exports = { Fsa, makeLookup, loadDictionary };
