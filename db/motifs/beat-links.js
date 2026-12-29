'use strict';
// Motiv-Werkstatt — Rohdaten für den Abgleich «Motiv am Beat geplant, im Text dort
// gefunden?» (lib/motif-beat-links.js). Nur Lesen.

const { db } = require('../connection');
require('../migrations');

// Nur Beats, die laut Plan schon geschrieben sind: ein geplanter oder verworfener
// Beat hat keine Stelle im Text, an der das Motiv fehlen könnte.
const _stmtWrittenBeatLinks = db.prepare(`
  SELECT mb.motif_id, mb.beat_id, b.titel
    FROM motif_beats mb
    JOIN motifs m ON m.id = mb.motif_id
    JOIN plot_beats b ON b.id = mb.beat_id
   WHERE m.book_id = ? AND m.user_email = ? AND b.status = 'im_buch' AND b.verworfen = 0
   ORDER BY mb.motif_id, mb.beat_id
`);
function listWrittenBeatLinks(bookId, userEmail) {
  return _stmtWrittenBeatLinks.all(parseInt(bookId), userEmail);
}

// Abschnitte je Motiv. Szenen-Treffer zählen über ihren Abschnitt, Score-Floor wie in
// occurrences.js (wörtliche Treffer haben score = null und zählen immer).
const _stmtOccPages = db.prepare(`
  SELECT DISTINCT o.motif_id, COALESCE(o.page_id, s.page_id) AS page_id
    FROM motif_occurrences o
    JOIN motifs m ON m.id = o.motif_id
    LEFT JOIN figure_scenes s ON s.id = o.scene_id
   WHERE m.book_id = ? AND m.user_email = ? AND o.hidden = 0
     AND (o.score IS NULL OR o.score >= ?)
     AND COALESCE(o.page_id, s.page_id) IS NOT NULL
`);
function occPages(bookId, userEmail, floor = 0) {
  return _stmtOccPages.all(parseInt(bookId), userEmail, Number(floor) || 0);
}

module.exports = { listWrittenBeatLinks, occPages };
