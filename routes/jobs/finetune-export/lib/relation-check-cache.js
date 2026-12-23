'use strict';
// Merker der Beziehungsprüfung ohne Export (GET /jobs/finetune-export/relation-check):
// jedes Öffnen der Finetune-Karte fragt dort an, und ohne Merker läse jedes den
// ganzen Buchtext. Ein Eintrag je Buch + User gilt, solange der Fingerabdruck
// (Abschnitte + Analyse, db/finetune-exports.js#bookFingerprint), die Sprache
// und die Namen im Buchbaum gleich sind. Klein und im Prozess: die
// ältesten Einträge fallen zuerst, ein Neustart leert ihn.

const crypto = require('crypto');
const { bookFingerprint } = require('../../../../db/finetune-exports');

const REL_CHECK_CACHE_MAX = 32;
const cache = new Map(); // `${bookId}|${userEmail}` → { key, result }, älteste zuerst

function relCheckKey({ pages, chMap, bookId, userEmail, lang }) {
  return crypto.createHash('sha1')
    .update(bookFingerprint(pages, { bookId, userEmail }))
    .update(`\0${lang}\0${JSON.stringify(chMap)}\0${pages.map(p => p.name || '').join('\0')}`)
    .digest('hex');
}

// `compute` läuft nur ohne gültigen Eintrag; sein Ergebnis wird gemerkt.
async function cachedRelationCheck(scope, compute) {
  const slot = `${scope.bookId}|${scope.userEmail}`;
  const key = relCheckKey(scope);
  const hit = cache.get(slot);
  cache.delete(slot);
  if (hit?.key === key) {
    cache.set(slot, hit);
    return hit.result;
  }
  const result = await compute();
  cache.set(slot, { key, result });
  if (cache.size > REL_CHECK_CACHE_MAX) cache.delete(cache.keys().next().value);
  return result;
}

module.exports = { cachedRelationCheck, REL_CHECK_CACHE_MAX };
