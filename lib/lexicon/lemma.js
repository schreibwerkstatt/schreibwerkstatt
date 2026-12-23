'use strict';
// Grundformen (Lemmata) — das eine Original liegt in public/js/shared/lemma.js;
// hier nur das Laden des Lexikons von der Platte (docs/wortschatz.md#grundformen).

const path = require('path');
const shared = require('../../public/js/shared/lemma.js');

const DICT_FILE = path.join(__dirname, '..', '..', 'public', shared.LEXICON_DICT);

let _lookup;
function _defaultLookup() {
  if (_lookup === undefined) {
    try {
      _lookup = require('./morfologik').loadDictionary(DICT_FILE);
    } catch {
      _lookup = null;
    }
  }
  return _lookup;
}

// lookup injizierbar für Tests; ohne Angabe das gebündelte Lexikon. null, wenn
// keins geladen werden kann (dann rechnet die Analyse ohne Grundformen).
function createLemmatizer(lookup = _defaultLookup()) {
  return shared.createLemmatizer(lookup);
}

module.exports = {
  createLemmatizer,
  lemmatizeSequence: shared.lemmatizeSequence,
  DICT_FILE,
  _ssVariants: shared._ssVariants,
};
