'use strict';
// Szenen schreiben: eine Zeile anlegen oder ersetzen. Gemeinsam für den Volllauf
// (routes/jobs/komplett/szenen-save.js) und den Delta-Lauf (./komplett-delta-save.js); welche
// Szene welche Zeile trifft, was ausgemustert wird und wer beteiligt ist, entscheiden sie.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

const _ins = db.prepare(`INSERT INTO figure_scenes
  (book_id, user_email, titel, wertung, kommentar, chapter_id, page_id, sort_order, stale, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ${NOW_ISO_SQL})`);
const _upd = db.prepare(`UPDATE figure_scenes
  SET titel=?, wertung=?, kommentar=?, chapter_id=?, page_id=?, sort_order=?, stale=0, updated_at=${NOW_ISO_SQL}
  WHERE id=?`);
const _linkFigure = db.prepare('INSERT OR IGNORE INTO scene_figures (scene_id, figure_id) VALUES (?, ?)');
const _linkLocation = db.prepare('INSERT OR IGNORE INTO scene_locations (scene_id, location_id) VALUES (?, ?)');
const _clearFigures = db.prepare('DELETE FROM scene_figures WHERE scene_id = ?');
const _clearLocations = db.prepare('DELETE FROM scene_locations WHERE scene_id = ?');

const _felder = (s) => [s.titel, s.wertung, s.kommentar, s.chapterId, s.pageId, s.sort_order];

/** @param {object} s  { titel, wertung, kommentar, chapterId, pageId, sort_order } → figure_scenes.id */
function insertScene(bookId, userEmail, s) {
  return Number(_ins.run(bookId, userEmail, ..._felder(s)).lastInsertRowid);
}

/** Alle Felder ersetzen; eine ausgemusterte Szene wird wieder aktiv. */
function updateScene(id, s) {
  _upd.run(..._felder(s), id);
}

/** Verknüpfen; Bestehendes bleibt. → 1 wenn neu, sonst 0 */
const linkSceneFigure = (sceneId, figureId) => _linkFigure.run(sceneId, figureId).changes;
const linkSceneLocation = (sceneId, locationId) => _linkLocation.run(sceneId, locationId).changes;
const clearSceneFigures = (sceneId) => { _clearFigures.run(sceneId); };
const clearSceneLocations = (sceneId) => { _clearLocations.run(sceneId); };

module.exports = { insertScene, updateScene, linkSceneFigure, linkSceneLocation, clearSceneFigures, clearSceneLocations };
