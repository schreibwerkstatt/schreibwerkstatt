'use strict';
// Teil der Volltextsuche (Facade lib/search.js re-exportiert).

const { db } = require('../../db/connection');
const logger = require('../../logger');
const { qMarks } = require('../validate');

// Treffer mit der ID anreichern, unter der die OBERFLAECHE die Entitaet
// adressiert (`nav_id`). Der Index fuehrt in `entity_id` durchgehend den
// INTEGER-PK der Tabelle — daran haengen alle Server-Konsumenten (Motiv-Scan,
// Beat-Verankerung, semantische Fusion) und der FK-Bezug.
//
// Figuren und Schauplaetze fuehren nach aussen aber ihre TEXT-ID
// (`figures.fig_id` / `locations.loc_id`): die Katalog-Listen (`GET /figures`,
// `GET /locations`) liefern sie als `id`, die Karten vergleichen damit
// (`selectedOrtId === o.id`) und der Deep-Link-Hash traegt sie. Ohne diese
// Aufloesung oeffnet ein Klick auf einen Volltext-Treffer zwar die Karte und
// schreibt eine plausible URL, findet die Zeile dort aber nie.
//
// Alle uebrigen Arten (page/chapter/book/scene/idea/song/research) fuehren ihren
// PK oeffentlich — dort ist `nav_id` schlicht die `entity_id`. Mutiert in-place.
function attachNavIds(rows) {
  for (const r of rows) r.nav_id = r.entity_id;
  const PUBLIC_ID_COLS = { figure: ['figures', 'fig_id'], location: ['locations', 'loc_id'] };
  for (const [kind, [table, col]] of Object.entries(PUBLIC_ID_COLS)) {
    const ids = rows.filter(r => r.kind === kind).map(r => r.entity_id);
    if (!ids.length) continue;
    let idRows;
    try {
      idRows = db.prepare(
        `SELECT id, ${col} AS pub FROM ${table} WHERE id IN (${qMarks(ids)})`
      ).all(...ids);
    } catch (e) {
      logger.warn(`[search] nav_id-Aufloesung fehlgeschlagen (${kind}): ${e.message}`);
      continue;
    }
    const map = new Map(idRows.map(r => [r.id, r.pub]));
    for (const r of rows) {
      if (r.kind === kind && map.get(r.entity_id)) r.nav_id = map.get(r.entity_id);
    }
  }
  return rows;
}

module.exports = { attachNavIds };
