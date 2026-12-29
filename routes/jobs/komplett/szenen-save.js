'use strict';
// Szenen und Lebensereignisse des Volllaufs speichern: auflösen, dem Bestand zuordnen,
// abgleichen. Die Zeilen selbst schreibt db/scenes-write.js, geteilt mit dem Delta-Lauf.
const { db, updateFigurenEvents } = require('../../../db/schema');
const { openTimeline } = require('../../../db/komplett-zeitstrahl-stand');
const { insertScene, updateScene, linkSceneFigure, linkSceneLocation, clearSceneFigures, clearSceneLocations } = require('../../../db/scenes-write');
const { matchScenes, dedupeScenesWithinRun } = require('../../../lib/entity-match');
const { pageIdInChapter, chapterIdByName } = require('../../../db/write-helpers');
const { ichErzaehlerFigureId } = require('./ich-erzaehler');

/** Match-Planung Szenen (NUR LESEND) — SSoT fuer beide Seiten: `saveSzenenAndEvents`
 *  ruft sie selbst, und der Job ruft sie VOR dem Speichern, um die unsicheren Paare vom
 *  KI-Judge beurteilen zu lassen. `resolved` sind die auf chapterId/pageId aufgeloesten
 *  Szenen (siehe resolveSzenenForSave), `locIdToDbId` die loc_id→locations.id-Map des
 *  Laufs. `hint` = Map(sceneHintKey → figure_scenes.id) der bestaetigten Paare. */
function planSzenenMatch(bookIdInt, email, resolved, locIdToDbId, hint = null) {
  const existing = db.prepare(
    'SELECT id, chapter_id, page_id, titel, stale FROM figure_scenes WHERE book_id = ? AND user_email IS ?'
  ).all(bookIdInt, email);
  // Indizien fuers Matching (lib/entity-match.js#sceneEvidence): die Seite ist das
  // staerkste Signal, dazu die beteiligten Figuren/Orte. Bestand haelt INTEGER-ids,
  // die neuen Szenen fig_id/loc_id-Strings des Laufs — beide Seiten auf die
  // Bestands-ids bringen, sonst findet der Vergleich nie eine Ueberschneidung.
  const exFigRows = db.prepare(`
    SELECT sf.scene_id AS sid, sf.figure_id AS fid FROM scene_figures sf
    JOIN figure_scenes fs ON fs.id = sf.scene_id
    WHERE fs.book_id = ? AND fs.user_email IS ?`).all(bookIdInt, email);
  const exLocRows = db.prepare(`
    SELECT sl.scene_id AS sid, sl.location_id AS lid FROM scene_locations sl
    JOIN figure_scenes fs ON fs.id = sl.scene_id
    WHERE fs.book_id = ? AND fs.user_email IS ?`).all(bookIdInt, email);
  const exBridges = new Map();
  const bucket = (sid) => {
    if (!exBridges.has(sid)) exBridges.set(sid, { figures: [], locations: [] });
    return exBridges.get(sid);
  };
  // Die Ich-Erzählstimme steht in jeder Szene (ichErzaehlerFigureId) und ist darum
  // kein Indiz: zählte sie, teilten alle Szenen eine Figur, und der Widerspruch
  // «anderer Abschnitt + disjunkte Figuren» griffe nie.
  const erzaehlerId = ichErzaehlerFigureId(bookIdInt, email);
  for (const r of exFigRows) if (r.fid !== erzaehlerId) bucket(r.sid).figures.push(r.fid);
  for (const r of exLocRows) bucket(r.sid).locations.push(r.lid);
  const exCands = existing.map(ex => {
    const b = exBridges.get(ex.id) || { figures: [], locations: [] };
    return { ...ex, figures: b.figures, locations: b.locations };
  });
  const figRows = db.prepare(
    'SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookIdInt, email);
  const figIdToRowId = Object.fromEntries(figRows.map(r => [r.fig_id, r.id]));
  const incoming = resolved.map(s => ({
    titel: s.titel, chapterId: s.chapterId, pageId: s.pageId, katalog_id: s.katalog_id,
    figures: (s.fig_ids || []).map(f => figIdToRowId[f]).filter(v => v != null && v !== erzaehlerId),
    locations: (s.ort_ids || []).map(l => locIdToDbId[l]).filter(Boolean),
  }));
  const plan = matchScenes(exCands, incoming, { hint });
  return { ...plan, existing };
}

/** Loest Szenen auf chapterId/pageId auf und dedupliziert Varianten desselben Laufs.
 *  Geteilt zwischen Match-Planung (Job) und Speichern — beide muessen auf DERSELBEN
 *  Szenenliste arbeiten, sonst zeigen die geplanten Indizes ins Leere. */
function resolveSzenenForSave(szenen, idMaps) {
  const resolvedRaw = szenen.map(s => {
    const chapterId = chapterIdByName(idMaps.chNameToId, s.kapitel);
    const pageId = s.seite
      ? pageIdInChapter(idMaps.pageNameToIdByChapter, chapterId, s.seite)
      : null;
    return { ...s, chapterId, pageId };
  });
  // Within-Run-Dedup: bisher gab es nur den EXAKTEN `titel|kapitel`-Schluessel im
  // Szenen-Backfill — zwei Titel-Varianten derselben Szene aus zwei Extraktions-
  // Paessen («Ankunft» / «Ankunft am Bahnhof», gleiche Seite) landeten als zwei
  // Szenen und beim naechsten Lauf als stale-Dublette. Konservativ (Kapitel gleich +
  // Titel-Teilmenge bzw. Seiten-Indiz), Pendant zu dedupeLocationsWithinRun.
  return dedupeScenesWithinRun(resolvedRaw);
}

/** Speichert Szenen und Figuren-Events in die DB. Gibt { szenenCount, eventsCount } zurück. */
function saveSzenenAndEvents(bookIdInt, email, szenen, assignments, locIdToDbId, idMaps, log, jobId, opts = {}) {
  // Teil-Lauf: die beiden Schritte teilen sich diesen Schreibpfad, sind aber
  // einzeln abwählbar. `writeSzenen: false` MUSS die Szenen-Transaktion ganz
  // auslassen — mit leerer Liste würde ihr Reconcile jede bestehende Szene als
  // verschwunden markieren (stale=1), also genau den Bestand entwerten, den das
  // Abwählen schützen soll.
  const writeSzenen = opts.writeSzenen !== false;
  const writeEvents = opts.writeEvents !== false;
  // Gespeichert wird die aufgeloeste, deduplizierte Liste — gezaehlt muss dieselbe werden,
  // sonst meldet Log und Job-Result die Szenen vor dem Within-Run-Dedup.
  let savedCount = 0;
  let abgleich = '';
  if (writeSzenen) db.transaction(() => {
    // Reconcile statt DELETE+INSERT, damit figure_scenes.id (und FK-Refs darauf:
    // research_item_links.scene_id, scene_locations) ueber Re-Analysen stabil bleibt.
    // figure_scenes hat keinen lauf-stabilen Identifier → Match ueber matchScenes (pro
    // Kapitel: Katalog-Anker → exakter Titel → Token-Teilmenge des Titels), damit leichte Titel-Varianten
    // zwischen Laeufen nicht als stale-Dublette akkumulieren; re-detektiert behaelt id +
    // stale=0, verschwundene → stale=1 statt Loeschen. Spiegelt das figures-/locations-
    // Reconcile-Netz.
    // Eingehende Szenen vorab auf chapter_id/page_id aufloesen (fuer Match-Key + Save).
    // Aufloesen + Within-Run-Dedup: der Job hat (falls er geplant hat) auf genau
    // dieser Liste geplant — siehe resolveSzenenForSave.
    const { szenen: resolved, unsure: dedupUnsure } = opts.resolved || resolveSzenenForSave(szenen, idMaps);
    savedCount = resolved.length;
    if (szenen.length !== resolved.length) {
      log.info(`Szenen-Within-Run-Dedup: ${szenen.length - resolved.length} Titel-Variante(n) derselben Szene verschmolzen.`);
    }
    // Within-Run-Verdachtsfaelle bleiben getrennt (Begruendung wie bei den Orten in
    // phases/orte.js): der Judge-Hint zeigt auf eine Bestands-Zeile, nicht auf einen
    // zweiten Eintrag desselben Laufs.
    if (dedupUnsure?.length) {
      log.info(`Szenen-Within-Run: ${dedupUnsure.length} aehnliche Titel-Paar(e) bewusst getrennt gelassen.`);
    }
    const sceneMatch = planSzenenMatch(bookIdInt, email, resolved, locIdToDbId, opts.matchHint || null);
    const existing = sceneMatch.existing;
    const matchOf = sceneMatch.matchOf;                // resolvedIndex → existingId
    const usedExisting = new Set(matchOf.values());
    // Verschwundene → stale=1 (Refs bleiben), statt Loeschen. Ausnahme: Szenen in Kapiteln,
    // deren Extraktion ausgefallen ist (`opts.keepChapterIds`) — dort sagt das Fehlen nichts.
    const keep = opts.keepChapterIds;
    const markStale = db.prepare('UPDATE figure_scenes SET stale = 1 WHERE id = ?');
    let ausgeschieden = 0;
    for (const ex of existing) {
      if (usedExisting.has(ex.id) || (keep?.size && keep.has(ex.chapter_id))) continue;
      markStale.run(ex.id);
      if (!ex.stale) ausgeschieden++;
    }
    abgleich = ` (${usedExisting.size} aus dem Bestand, ${resolved.length - usedExisting.size} neu, ${ausgeschieden} nicht mehr gefunden)`;

    // scene_figures.figure_id ist INTEGER (figures.id) seit Mig 73 — Lookup TEXT → INT.
    const figRows = db.prepare(
      'SELECT id, fig_id FROM figures WHERE book_id = ? AND user_email IS ?'
    ).all(bookIdInt, email);
    const figIdToRowId = Object.fromEntries(figRows.map(r => [r.fig_id, r.id]));
    const erzaehlerId = ichErzaehlerFigureId(bookIdInt, email);
    let erzaehlerErgaenzt = 0;
    for (let i = 0; i < resolved.length; i++) {
      const s = resolved[i];
      const existingId = matchOf.get(i);
      const sceneId = existingId ?? insertScene(bookIdInt, email, s);
      if (existingId != null) {
        updateScene(sceneId, s);
        // Analyse-Bridges neu schreiben (CASCADE-Kinder ohne externe Refs).
        clearSceneFigures(sceneId);
        clearSceneLocations(sceneId);
      }
      for (const fid of s.fig_ids) {
        const rowId = figIdToRowId[fid];
        if (rowId != null) linkSceneFigure(sceneId, rowId);
      }
      if (erzaehlerId != null && linkSceneFigure(sceneId, erzaehlerId)) erzaehlerErgaenzt++;
      for (const locIdStr of s.ort_ids) {
        const dbLocId = locIdToDbId[locIdStr];
        if (dbLocId) linkSceneLocation(sceneId, dbLocId);
      }
    }
    if (erzaehlerErgaenzt) {
      log.info(`Szenen: Ich-Erzählstimme (figures.id ${erzaehlerId}) in ${erzaehlerErgaenzt} von ${resolved.length} Szene(n) ergänzt.`);
    }
  })();

  const eventsCount = writeEvents ? assignments.reduce((s, a) => s + (a.lebensereignisse?.length || 0), 0) : 0;
  if (eventsCount > 0) {
    openTimeline(bookIdInt, email);
    updateFigurenEvents(bookIdInt, assignments, email, idMaps);
  }
  // `figure_appearances` baut der Job selbst neu auf, gleich nach diesem Aufruf
  // (rebuildFigureAppearances) — dort liegt die konsolidierte Figuren-Liste, die als
  // dritte Quelle dazugehört. Hier wird der Index absichtlich nicht angefasst.
  // Den Suchindex führt ebenfalls der Job nach (refreshKindsForBook), in Häppchen.
  log.info(`${savedCount} Szenen${abgleich}, ${eventsCount} Ereignisse gespeichert.`);
  return { szenenCount: savedCount, eventsCount };
}

module.exports = {
  planSzenenMatch, resolveSzenenForSave, saveSzenenAndEvents,
};
