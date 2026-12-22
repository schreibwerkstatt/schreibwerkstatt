'use strict';
// Genauigkeit der KI-Verortung eines Schauplatzes (docs/geocode.md).
//
// locations.geo_fallback: Gemeinde, auf die der Geocoder ausweichen musste, weil
//   er das Objekt aus geo_query («Säliwald, Olten») in dieser Gemeinde nicht fand —
//   lat/lng liegen dann nur auf der Gemeinde («Olten»). NULL = Treffer auf geo_query
//   selbst bzw. Position von Hand. Gilt nur, solange lat/lng gesetzt sind; jeder
//   Koordinaten-Patch nullt die Spalte.
// Bestandszeilen bleiben NULL (unbekannt): ob ein alter Treffer nur die Gemeinde
// war, lässt sich ohne neuen Geocoder-Lauf nicht mehr feststellen.
module.exports = {
  version: 399,
  up(db) {
    const cols = new Set(db.prepare('PRAGMA table_info(locations)').all().map(c => c.name));
    if (!cols.has('geo_fallback')) db.exec('ALTER TABLE locations ADD COLUMN geo_fallback TEXT');
  },
};
