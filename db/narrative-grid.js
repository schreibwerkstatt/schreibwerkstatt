'use strict';
// Lesepfad des Erzählrasters (Erzählprofil-Karte): sammelt die Zeilen, die Verdichtung ist
// pure (lib/narrative-grid.js). Eigenes db/-Modul, weil es Abschnitts- und Kapitelnamen zur
// Lesezeit braucht (CLAUDE.md «Content-Store-Facade als einziger Eintrittspunkt»).
// Kein Cache, kein KI-Call: jede Änderung an Text, Figuren, Ereignissen oder Gliederung
// steht beim nächsten Öffnen da.
const { db } = require('./connection');
require('./migrations');
const { buildNarrativeGrid } = require('../lib/narrative-grid');
const { listLiveChapters } = require('./narrative-profiles');

// Lesereihenfolge innerhalb des Kapitels. Abschnitte ohne (existierendes) Kapitel tragen
// chapter_id null; die eines ausgeschlossenen Kapitels fallen unten heraus.
const _stmtPages = db.prepare(`
  SELECT p.page_id, p.page_name AS name, c.chapter_id, ps.words, ps.chars, ps.dialog_chars,
         COALESCE(json_extract(ps.pronoun_counts, '$.ich.narr'), 0) AS ich
    FROM pages p
    JOIN page_stats ps ON ps.page_id = p.page_id
    LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
   WHERE p.book_id = ? AND ps.chars > 0
   ORDER BY p.position, p.page_id
`);

// Bei MAX() nimmt SQLite die übrigen Spalten aus der Zeile des Maximums.
const _stmtTopByPage = db.prepare(`
  SELECT m.page_id, m.figure_id, MAX(m.count) AS n
    FROM page_figure_mentions m
    JOIN figures f ON f.id = m.figure_id
   WHERE f.book_id = ? AND f.user_email IS ? AND f.stale = 0 AND m.count > 0
   GROUP BY m.page_id
`);
const _stmtByChapter = db.prepare(`
  SELECT p.chapter_id, m.figure_id, SUM(m.count) AS count
    FROM page_figure_mentions m
    JOIN figures f ON f.id = m.figure_id
    JOIN pages p ON p.page_id = m.page_id
   WHERE f.book_id = ? AND f.user_email IS ? AND f.stale = 0 AND p.chapter_id IS NOT NULL AND m.count > 0
   GROUP BY p.chapter_id, m.figure_id
`);
const _stmtFiguren = db.prepare(
  'SELECT id, fig_id, name FROM figures WHERE book_id = ? AND user_email IS ? AND stale = 0');
const _stmtEvents = db.prepare(`
  SELECT zp.page_id, e.datum_year AS jahr, e.datum_month AS monat,
         e.datum_ende_year AS endeJahr, e.datum_ende_month AS endeMonat
    FROM zeitstrahl_events e
    JOIN zeitstrahl_event_pages zp ON zp.event_id = e.id
   WHERE e.book_id = ? AND e.user_email = ? AND zp.page_id IS NOT NULL AND e.datum_year IS NOT NULL
`);

/** Erzählraster eines Buchs für einen User. `perspektive`: Soll- bzw. überwiegende
 *  Perspektive (narrative-profiles.js#getChapterNarrativeProfile → `basis`). */
function getNarrativeGrid(bookId, userEmail, { perspektive = null } = {}) {
  const id = parseInt(bookId);
  const email = userEmail || null;
  const chapters = listLiveChapters(id).map(c => ({
    chapter_id: c.chapter_id, chapter_name: c.kapitel, parent_chapter_id: c.parent_chapter_id, position: c.pos,
  }));
  const live = new Set(chapters.map(c => c.chapter_id));
  const pages = _stmtPages.all(id).filter(p => p.chapter_id == null || live.has(p.chapter_id));
  const mentionsByChapter = new Map();
  for (const m of _stmtByChapter.all(id, email)) {
    const k = String(m.chapter_id);
    if (!mentionsByChapter.has(k)) mentionsByChapter.set(k, []);
    mentionsByChapter.get(k).push(m);
  }
  return buildNarrativeGrid({
    chapters, pages, mentionsByChapter, perspektive,
    events: _stmtEvents.all(id, email || ''),
    topByPage: new Map(_stmtTopByPage.all(id, email).map(r => [r.page_id, r.figure_id])),
    figuren: new Map(_stmtFiguren.all(id, email).map(f => [f.id, { id: f.fig_id, name: f.name }])),
  });
}

module.exports = { getNarrativeGrid };
