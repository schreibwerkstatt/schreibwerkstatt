'use strict';
// Live-Abgleich der Bereiche, die an einem Abschnitt haengen, nach einer
// Strukturaenderung (zusammenfuehren, teilen, loeschen). Der Buch-Kanal meldet
// Bereiche ausserhalb des Manuskripts sonst nur ueber den Pfad des Writes
// (lib/live-writes.js#LIVE_KINDS: /ideen, /research …) — ein Write unter
// /content/pages/… traefe keinen davon, und ein offenes Ideen-Board oder eine
// Recherche-Karte in einem anderen Tab/Geraet zeigte bis zum Neuladen den alten
// Abschnitt. Das Manuskript selbst laeuft ueber emitBookChange.
//
// Bereichsnamen: public/js/app/app-collab-stream.js#KIND_CARDS.

const { emitBookMeta } = require('../book-events');

// Tabelle (wie im `moved`-Protokoll der Backends: `<tabelle>.<spalte>`) → Bereich.
const KIND_BY_TABLE = {
  ideen: 'ideen',
  idee_check_hints: 'ideen',
  research_item_links: 'recherche',
  research_item_findings: 'recherche',
  share_links: 'shareLinks',
  motif_pages: 'motiv',
  motif_occurrences: 'motiv',
  plot_beat_occurrences: 'plot',
  plot_beat_abgleich: 'plot',
  plot_beat_abgleich_stellen: 'plot',
  chat_sessions: 'chat',
  figures: 'figuren',
  draft_figure_occurrences: 'figuren',
  figure_age_belege: 'figuren',
  figure_inner_facts: 'figuren',
  figure_view_steps: 'figuren',
  figure_jobs: 'figuren',
  figure_hobbies: 'figuren',
  locations: 'orte',
  songs: 'songs',
};

// Was beim Loeschen eines Abschnitts per FK mitgeht (CASCADE/SET NULL) — ohne
// Zaehlung, das Backend loescht ueber die FKs.
const DELETE_KINDS = ['ideen', 'redaktion', 'recherche', 'shareLinks', 'comments', 'chat', 'motiv', 'plot', 'ablage'];

/** Bereiche aus einem `moved`-Protokoll ({ 'ideen.page_id': 2, … }). */
function kindsFromMoved(moved) {
  const kinds = new Set();
  for (const [key, n] of Object.entries(moved || {})) {
    if (!n) continue;
    const kind = KIND_BY_TABLE[key.split('.')[0]];
    if (kind) kinds.add(kind);
  }
  return [...kinds];
}

function emitAnchorKinds(bookId, kinds) {
  if (!bookId) return;
  for (const kind of new Set(kinds)) emitBookMeta(bookId, kind);
}

module.exports = { KIND_BY_TABLE, DELETE_KINDS, kindsFromMoved, emitAnchorKinds };
