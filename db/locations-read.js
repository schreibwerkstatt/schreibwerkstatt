'use strict';
// Schauplatz-Katalog eines Buchs fuer die Karte (GET /locations/:book_id). Eigenes
// Modul, weil die Kapitelnamen per JOIN auf `chapters` kommen — ein solcher Join
// gehoert nicht in den Route-Handler (CLAUDE.md „Content-Store-Facade").
//
// Ausgeliefert wird die oeffentliche Kennung `loc_id` als `id`, dazu die INTEGER-PK als
// `row_id` (nur Vorbedingung der Schreibrouten, nie Adresse). `parent` ist entsprechend die loc_id des Elternorts.

const { db } = require('./connection');
require('./migrations');
const { inClause } = require('../lib/validate');
const { pageChapters, firstMentionChapterResolver } = require('./content-names');
const { manualFieldSet } = require('./location-fields');
const { listLocationAliasesByLocation } = require('./location-aliases');
const { listMentionPages } = require('./catalog-mentions');
const { worldFactsByName } = require('./world-facts-by-name');

function listLocationsForBook(bookId, userEmail) {
  const rows = db.prepare(`
    SELECT l.id, l.loc_id, l.name, l.typ, l.beschreibung, l.erste_erwaehnung, l.erste_erwaehnung_page_id,
           l.stimmung, l.land, l.lat, l.lng, l.geo_query, l.geo_land, l.geo_fallback, l.stale, l.updated_at,
           l.manually_edited, l.manually_created, l.manual_fields, l.ki_name, p.loc_id AS parent_loc_id
    FROM locations l
    LEFT JOIN locations p ON p.id = l.parent_id
    WHERE l.book_id = ? AND l.user_email IS ?
    ORDER BY l.sort_order, l.id
  `).all(bookId, userEmail || null);
  if (!rows.length) return null;

  const { sql, values } = inClause(rows.map(r => r.id));
  const figMap = {};
  for (const lf of db.prepare(`
    SELECT lf.location_id, f.fig_id
    FROM location_figures lf JOIN figures f ON f.id = lf.figure_id
    WHERE lf.location_id IN ${sql}
  `).all(...values)) (figMap[lf.location_id] ??= []).push(lf.fig_id);

  const kapMap = {};
  for (const lc of db.prepare(`
    SELECT lc.location_id, lc.chapter_id, c.chapter_name, lc.haeufigkeit
    FROM location_chapters lc
    LEFT JOIN chapters c ON c.chapter_id = lc.chapter_id
    WHERE lc.location_id IN ${sql}
    ORDER BY lc.haeufigkeit DESC
  `).all(...values)) {
    (kapMap[lc.location_id] ??= []).push({ chapter_id: lc.chapter_id, name: lc.chapter_name, haeufigkeit: lc.haeufigkeit });
  }

  // Fallback-Kapitel: ohne location_chapters, aber mit Erste-Erwähnung-Seite leitet
  // sich das Kapitel aus deren chapter_id ab.
  const derivePageIds = [...new Set(
    rows.filter(r => !kapMap[r.id] && r.erste_erwaehnung_page_id).map(r => r.erste_erwaehnung_page_id),
  )];
  const pageChapterMap = {};
  if (derivePageIds.length) {
    for (const [pageId, pc] of pageChapters(derivePageIds)) {
      pageChapterMap[pageId] = { chapter_id: pc.chapter_id, name: pc.chapter_name, haeufigkeit: 1, derived: true };
    }
  }

  // «Erste Erwähnung» darf laut Schema auch ein Kapitelname sein; ohne Abschnitts-
  // Treffer zeigt die Karte dann einen Kapitel-Verweis statt Rohtext.
  const firstMentionChapter = firstMentionChapterResolver(bookId);
  // Vom Autor bestätigte Aliasse (location_aliases) — Detail der Karte, Namensvorschläge im
  // Notebook-Editor (public/js/editor/notebook/name-complete-index.js).
  const aliasMap = listLocationAliasesByLocation(bookId, userEmail);

  const vorkommen = listMentionPages('location', bookId, userEmail);
  // Buchfakten über den Ort. Ein Doppelname («Rhein / Rheinpromenade») zählt mit jedem Teil.
  const factsFor = worldFactsByName(bookId, userEmail, ['ort']);
  const orte = rows.map(r => ({
    id:                       r.loc_id,
    // Vorbedingung der Schreibrouten (`expect_id`): loc_ids vergibt jeder Lauf neu.
    row_id:                   r.id,
    stale:                    !!r.stale,
    name:                     r.name,
    aliases:                  aliasMap.get(r.id) || [],
    typ:                      r.typ,
    beschreibung:             r.beschreibung,
    erste_erwaehnung:         r.erste_erwaehnung,
    erste_erwaehnung_page_id: r.erste_erwaehnung_page_id || null,
    erste_erwaehnung_chapter_id: r.erste_erwaehnung_page_id ? null : firstMentionChapter(r.erste_erwaehnung),
    stimmung:                r.stimmung,
    land:                     r.land || null,
    lat:                      r.lat != null ? r.lat : null,
    lng:                      r.lng != null ? r.lng : null,
    geo_query:                r.geo_query || null,
    geo_land:                 r.geo_land || null,
    // Nur mit Koordinaten aussagekräftig: Pin liegt bloss auf dieser Gemeinde.
    geo_fallback:             (r.lat != null && r.geo_fallback) || null,
    parent:                   r.parent_loc_id || null,
    manually_edited:          !!r.manually_edited,
    manually_created:         !!r.manually_created,
    // Vom Autor geschützte Felder; `analysis_known` = die Analyse hat den Ort je
    // geliefert (sonst gibt es keine Analyse-Werte zum Übernehmen).
    manual_fields:            [...manualFieldSet(r)],
    analysis_known:           r.ki_name != null,
    figuren:                  figMap[r.id] || [],
    vorkommen:                vorkommen.get(r.loc_id) || [],
    welt_fakten:              factsFor([r.name, ...String(r.name || '').split(' / '), ...(aliasMap.get(r.id) || [])]),
    kapitel:                  kapMap[r.id] || (pageChapterMap[r.erste_erwaehnung_page_id] ? [pageChapterMap[r.erste_erwaehnung_page_id]] : []),
  }));
  // Jüngster Stand über alle Orte (ein manueller Edit stempelt nur seine Zeile).
  const updated_at = rows.reduce((max, r) => (r.updated_at && (!max || r.updated_at > max) ? r.updated_at : max), null);
  return { orte, updated_at };
}

// Ortsname per locations.id fuer Treffer des Embedding-Index (Kind `location`).
// Ohne `opts.userEmail`-Schluessel ungescoped; mit Schluessel nur, wenn der Ort dem
// User gehoert (Analyse-Daten sind user-scoped, der Index haengt nur am Buch).
// undefined = Ort fehlt bzw. gehoert einem anderen User.
const _stmtLocName = db.prepare('SELECT name AS t FROM locations WHERE id = ?');
const _stmtLocNameForUser = db.prepare('SELECT name AS t FROM locations WHERE id = ? AND user_email IS ?');
function getLocationName(locationId, opts = {}) {
  if (Object.prototype.hasOwnProperty.call(opts, 'userEmail')) {
    return _stmtLocNameForUser.get(locationId, opts.userEmail ?? null)?.t;
  }
  return _stmtLocName.get(locationId)?.t;
}

// Orts-Hierarchie als schlanke Map loc_id → parent_loc_id (nur Orte mit Elternort).
// Für Rechnungen, die „liegt A in B" brauchen (Zeit-Messung der Plot-Werkstatt),
// ohne die Figuren-/Kapitel-Joins von listLocationsForBook. Scope Buch + User: die
// loc_id (`ort_N`) ist nur je Analyse eindeutig — zwei Leute am selben Buch haben
// je ein `ort_1`, und ohne Filter überschriebe die eine Hierarchie die andere.
const _stmtLocParents = db.prepare(`
  SELECT l.loc_id, p.loc_id AS parent_loc_id
    FROM locations l JOIN locations p ON p.id = l.parent_id
   WHERE l.book_id = ? AND l.user_email IS ?
`);
function locationParentMap(bookId, userEmail) {
  return new Map(_stmtLocParents.all(bookId, userEmail || null).map(r => [r.loc_id, r.parent_loc_id]));
}

// Schlanke Namensliste (loc_id, Name, Elternort) für Auswahl und Auflösung — etwa
// die Schauplatz-Felder der Plot-Chat-Vorschläge —, ohne die Figuren-/Kapitel-Joins
// von listLocationsForBook. Gleicher Scope wie dort (Buch + User).
const _stmtLocNames = db.prepare(`
  SELECT l.loc_id, l.name, p.name AS parent_name
    FROM locations l
    LEFT JOIN locations p ON p.id = l.parent_id
   WHERE l.book_id = ? AND l.user_email IS ?
   ORDER BY l.sort_order, l.id
`);
function listLocationNames(bookId, userEmail) {
  return _stmtLocNames.all(bookId, userEmail || null);
}

module.exports = { listLocationsForBook, listLocationNames, getLocationName, locationParentMap };
