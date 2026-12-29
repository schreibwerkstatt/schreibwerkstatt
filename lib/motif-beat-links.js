'use strict';
// Eingabe des Befunds `beatOhneMotiv` (lib/motif-consistency.js): je Motiv-Beat-
// Verknüpfung die Abschnitte, in denen der Beat bzw. das Motiv gefunden wurde.
// Geteilt von GET /motifs/consistency und dem KI-Job, damit Messung und Vorbefund
// im Prompt dieselben sind.
//
// Beat-Seite = die Belege, die auch das Board am Beat zeigt (`top` samt Score-Floor
// und Volltext-Prüfung), nicht jeder schwache Treffer.

const motifsDb = require('../db/motifs');
const plotDb = require('../db/plot');
const { anchorReadOpts } = require('./plot-anchor-opts');

function loadMotifBeatLinks(bookId, userEmail, motifFloor) {
  const links = motifsDb.listWrittenBeatLinks(bookId, userEmail);
  if (!links.length) return [];
  const motifPages = new Map();
  for (const r of motifsDb.occPages(bookId, userEmail, motifFloor)) {
    if (!motifPages.has(r.motif_id)) motifPages.set(r.motif_id, []);
    motifPages.get(r.motif_id).push(r.page_id);
  }
  const beatOcc = plotDb.beatOccurrenceMap(bookId, userEmail, anchorReadOpts(userEmail));
  return links.map(l => ({
    ...l,
    beatPages: [...new Set((beatOcc.get(l.beat_id)?.top || []).map(t => t.page_id))],
    motifPages: motifPages.get(l.motif_id) || [],
  }));
}

module.exports = { loadMotifBeatLinks };
