'use strict';
// Abschnitts-Treffer um ihr Kapitel ergänzen (`chapter_id` + `chapter`), damit die
// Suchkarte es als Kapitel-Referenz zeigt. Geteilt von Volltext (lib/search.js) und
// sinngemässer Suche (routes/search.js). Zuordnung zur Lesezeit, kein Snapshot.
// Mutiert die Treffer in-place und gibt sie zurück.

const logger = require('../../logger');

function attachChapters(hits) {
  const pageIds = [...new Set(hits.filter(h => h.kind === 'page').map(h => h.entity_id))];
  if (!pageIds.length) return hits;
  let map;
  try {
    // Lazy: content-names bereitet Statements beim Laden vor (braucht das fertige Schema).
    map = require('../../db/content-names').pageChapters(pageIds);
  } catch (e) {
    logger.warn(`[search] Kapitel-Anreicherung fehlgeschlagen: ${e.message}`);
    return hits;
  }
  for (const h of hits) {
    const c = h.kind === 'page' ? map.get(h.entity_id) : null;
    if (c) { h.chapter_id = c.chapter_id; h.chapter = c.chapter_name; }
  }
  return hits;
}

module.exports = { attachChapters };
