'use strict';
// Quelldaten des Fine-Tuning-Exports (routes/jobs/finetune-export/data-loader.js):
// Figuren, Orte, Szenen und ihre Kanten eines Buchs + Users als rohe Zeilen.
// Die Kapitel-/Abschnittsnamen der Relationen löst der JOIN hier auf, nicht im
// Job (Content-Store-Regel, Muster db/sources/citations.js#listSourceCitations).
//
// Nur aktive Einträge: ausgemusterte Figuren (db/figures/active.js), Orte und
// Szenen (`stale = 1`, von der letzten Komplettanalyse nicht wiedergefunden)
// fallen samt ihren Kanten weg. Eine alte Dublette einer umbenannten Figur gäbe
// im Training sonst zwei widersprüchliche Antworten auf «Wer ist X?».

const { db } = require('./connection');
require('./migrations');
const { activeFigureSql } = require('./figures/active');
const { appearanceCountSql } = require('./figures/appearance-count');

const F = activeFigureSql('f');
// Orte tragen Zeilen ohne User (Alt-Bestand): `user_email IS NULL` gilt dann mit.
const LOC_USER = '(l.user_email = ? OR (? IS NULL AND l.user_email IS NULL))';
const LOC_ACTIVE = 'l.stale = 0';
const SCENE_ACTIVE = 'fs.stale = 0';

function loadFinetuneSourceRows(bookId, userEmail) {
  const figRows = db.prepare(`
    SELECT f.fig_id, f.id AS pk, f.name, f.kurzname, f.typ, f.beschreibung, f.beruf, f.geschlecht, f.geburtstag, f.sozialschicht,
           f.praesenz, f.rolle, f.motivation, f.konflikt, f.entwicklung, f.arc, f.aeusseres, f.stimme,
           f.hintergrund, f.schluesselzitate,
           GROUP_CONCAT(DISTINCT ft.tag) AS tags_csv
    FROM figures f
    LEFT JOIN figure_tags ft ON ft.figure_id = f.id
    WHERE f.book_id = ? AND f.user_email = ? AND ${F}
    GROUP BY f.id
    ORDER BY f.sort_order
  `).all(bookId, userEmail);

  const locRows = db.prepare(`
    SELECT l.id AS pk, l.loc_id, l.name, l.typ, l.beschreibung, l.erste_erwaehnung, l.stimmung,
           LOWER(COALESCE(l.land, l.geo_land, '')) AS land
    FROM locations l
    WHERE l.book_id = ? AND ${LOC_USER} AND ${LOC_ACTIVE}
    ORDER BY l.sort_order
  `).all(bookId, userEmail, userEmail);

  const locChaptersRows = db.prepare(`
    SELECT lc.location_id, lc.chapter_id, c.chapter_name, lc.haeufigkeit
    FROM location_chapters lc
    JOIN locations l ON l.id = lc.location_id
    LEFT JOIN chapters c ON c.chapter_id = lc.chapter_id
    WHERE l.book_id = ? AND ${LOC_USER} AND ${LOC_ACTIVE}
    ORDER BY lc.haeufigkeit DESC, c.chapter_name
  `).all(bookId, userEmail, userEmail);

  const locFigRows = db.prepare(`
    SELECT lf.location_id, f.fig_id
    FROM location_figures lf
    JOIN figures f ON f.id = lf.figure_id
    JOIN locations l ON l.id = lf.location_id
    WHERE l.book_id = ? AND ${LOC_USER} AND ${LOC_ACTIVE} AND ${F}
  `).all(bookId, userEmail, userEmail);

  const sceneLocRows = db.prepare(`
    SELECT sl.scene_id, l.loc_id
    FROM scene_locations sl
    JOIN locations l ON l.id = sl.location_id
    JOIN figure_scenes fs ON fs.id = sl.scene_id
    WHERE fs.book_id = ? AND fs.user_email = ? AND ${SCENE_ACTIVE} AND ${LOC_ACTIVE}
  `).all(bookId, userEmail);

  const figAppRows = db.prepare(`
    SELECT fa.figure_id, fa.chapter_id, c.chapter_name, ${appearanceCountSql('fa')} AS auftritte
    FROM figure_appearances fa
    JOIN figures f ON f.id = fa.figure_id
    LEFT JOIN chapters c ON c.chapter_id = fa.chapter_id
    WHERE f.book_id = ? AND f.user_email = ? AND ${F}
    ORDER BY auftritte DESC, c.chapter_name
  `).all(bookId, userEmail);

  const figEvtRows = db.prepare(`
    SELECT fe.id, fe.figure_id, fe.datum, fe.datum_label, fe.datum_year, fe.datum_month, fe.datum_day,
           fe.datum_ende_year, fe.datum_ende_month, fe.datum_ende_day, fe.story_tag, fe.datum_unsicher,
           fe.ereignis, fe.bedeutung, fe.typ, fe.subtyp, fe.storyline_id, fe.chapter_id, fe.page_id
    FROM figure_events fe
    JOIN figures f ON f.id = fe.figure_id
    WHERE f.book_id = ? AND f.user_email = ? AND ${F}
    ORDER BY fe.sort_order
  `).all(bookId, userEmail);

  const figRelRows = db.prepare(`
    SELECT r.id AS rel_id, ff.fig_id AS from_fig_id, ft.fig_id AS to_fig_id,
           r.typ, r.beschreibung
    FROM figure_relations r
    JOIN figures ff ON ff.id = r.from_fig_id
    JOIN figures ft ON ft.id = r.to_fig_id
    WHERE r.book_id = ? AND r.user_email = ? AND ${activeFigureSql('ff')} AND ${activeFigureSql('ft')}
  `).all(bookId, userEmail);

  // Kapitel-Extract-Cache: Kapitel-Ebene + Buch-Ebene (Single-Pass). Die
  // Cache-Tabellen halten den User als '' statt NULL.
  const extractCacheRows = [
    ...db.prepare('SELECT extract_json FROM chapter_extract_cache WHERE book_id = ? AND user_email = ?')
      .all(bookId, userEmail || ''),
    ...db.prepare('SELECT extract_json FROM book_extract_cache WHERE book_id = ? AND user_email = ?')
      .all(bookId, userEmail || ''),
  ];

  const sceneRows = db.prepare(`
    SELECT fs.id, c.chapter_name AS kapitel, p.page_name AS seite,
           fs.titel, fs.wertung, fs.kommentar, fs.chapter_id, fs.page_id
    FROM figure_scenes fs
    LEFT JOIN chapters c ON c.chapter_id = fs.chapter_id
    LEFT JOIN pages    p ON p.page_id    = fs.page_id
    WHERE fs.book_id = ? AND fs.user_email = ? AND ${SCENE_ACTIVE}
    ORDER BY fs.sort_order
  `).all(bookId, userEmail);

  const sceneFigRows = db.prepare(`
    SELECT sf.scene_id, f.fig_id
    FROM scene_figures sf
    JOIN figures f ON f.id = sf.figure_id
    JOIN figure_scenes fs ON fs.id = sf.scene_id
    WHERE fs.book_id = ? AND fs.user_email = ? AND ${SCENE_ACTIVE} AND ${F}
  `).all(bookId, userEmail);

  return {
    figRows, locRows, locChaptersRows, locFigRows, sceneLocRows,
    figAppRows, figEvtRows, figRelRows, extractCacheRows, sceneRows, sceneFigRows,
  };
}

module.exports = { loadFinetuneSourceRows };
