'use strict';
// Lesepfad der Fehler-Heatmap. Eigenes db/-Modul, weil die Aggregation
// Seiten-/Kapitelnamen zur Lesezeit braucht: der Namens-JOIN auf `pages`/
// `chapters` gehoert laut CLAUDE.md ("Content-Store-Facade als einziger
// Eintrittspunkt") nicht in den Route-Handler, sondern hierher — Muster
// db/sources/citations.js#listSourceCitations.
//
// Rein lesend, kein Schreibpfad. Die Verdichtung selbst ist pure und liegt in
// [lib/fehler-heatmap.js](../lib/fehler-heatmap.js).

const { db } = require('./connection');

// Seiten des Buchs mit Kapitel-Zuordnung + Woerter-Nenner fuer die Dichte.
// `c.position` ist die Lesereihenfolge (0-basiert, lueckenlos, Depth-First —
// materialisiert von db/book-order.js) und der Sortierschluessel der Zeilen;
// `chapter_id` waere blosse Anlage-Reihenfolge. Muster wie
// db/sources/citations.js#listSourceCitations (ORDER BY c.position, p.position).
// `c.chapter_id` statt `p.chapter_id`: zeigt ein Abschnitt auf ein Kapitel, das
// es nicht (mehr) gibt, faellt er unter „nicht zugeordnet" statt eine Zeile ohne
// Namen mit totem Sprungziel zu bilden.
const _stmtPages = db.prepare(`
  SELECT p.page_id, p.page_name, c.chapter_id, c.chapter_name, c.position,
         COALESCE(ps.words, 0) AS words,
         COALESCE(ps.chars, 0) = 0 AS leer
  FROM pages p
  LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
  LEFT JOIN page_stats ps ON ps.page_id = p.page_id
  WHERE p.book_id = ?
  ORDER BY c.position, p.position
`);

// Juengster Check pro Seite = aktueller Findings-Stand; alle Checks mit
// applied_errors_json — die Union daraus ist kumulativ. Beide Abfragen liefern
// nur Schluessel: die Befund-JSONs eines Buchs sind mehrere MB und werden je
// Abschnitt nachgelesen (heatmapSource), damit nie alles am Stueck anfaellt.
// Buchweit, ohne user_email-Filter — wie die Fassungs-Kennzahl des Trends
// (lib/lektorat-metrics.js); sonst zeigte die Karte zwei Zaehlbasen
// nebeneinander, sobald mehr als eine Person am Buch lektoriert. Juengster =
// groesstes checked_at, bei Gleichstand groesste id (lektorat-findings.js#compareChecks).
const _stmtLatestIds = db.prepare(`
  WITH latest AS (
    SELECT id, page_id,
           ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY checked_at DESC, id DESC) AS rn
    FROM page_checks
    WHERE book_id = ?
  )
  SELECT id, page_id FROM latest WHERE rn = 1
`);
// ORDER BY ist Teil des Vertrags, nicht Kosmetik: bei gleich vielen Vorkommen
// eines `original` behaelt die Union den ERSTEN Lauf. Traegt derselbe Satz in
// zwei Laeufen unterschiedliche `typ`-Werte (Re-Lektorat klassifiziert um),
// waere ohne Sortierung SQL-seitig unbestimmt, welcher gewinnt — mit ihr immer
// der aeltere Lauf. Gleiche Ordnung wie compareChecks (checked_at, dann id).
const _stmtAppliedIds = db.prepare(`
  SELECT id, page_id
  FROM page_checks
  WHERE book_id = ? AND applied_errors_json IS NOT NULL
  ORDER BY checked_at ASC, id ASC
`);
// `id`/`checked_at`/`saved_at` braucht lib/lektorat-findings.js, um zu
// entscheiden, welche Annahmen den juengsten Stand betreffen; `words` ist die
// Wortzahl des geprueften Stands (NULL bei Laeufen vor Migration 354 → Fallback
// auf page_stats).
const _stmtCheck = db.prepare(`
  SELECT id, page_id, checked_at, errors_json, applied_errors_json, words FROM page_checks WHERE id = ?
`);
const _stmtApplied = db.prepare(`
  SELECT id, page_id, checked_at, saved_at, applied_errors_json FROM page_checks WHERE id = ?
`);

// Gliederung des Buchs: ein Oberkapitel verdichtet seinen Teilbaum, auch ohne
// eigene Abschnitte (lib/chapter-rollup.js).
const _stmtChapters = db.prepare(`
  SELECT chapter_id, chapter_name, parent_chapter_id, position
  FROM chapters WHERE book_id = ?
`);

/** Quelle fuer lib/fehler-heatmap.js#buildFehlerHeatmapPaced, buchweit:
 *  { pages, chapters, checkFor(pageId), appliedFor(pageId) }. Die beiden Leser
 *  holen die Zeilen erst beim Aufruf; ein dazwischen geloeschter Check fehlt. */
function heatmapSource(bookId) {
  const latest = new Map(_stmtLatestIds.all(bookId).map(r => [r.page_id, r.id]));
  const applied = new Map();
  for (const r of _stmtAppliedIds.all(bookId)) {
    if (!applied.has(r.page_id)) applied.set(r.page_id, []);
    applied.get(r.page_id).push(r.id);
  }
  return {
    pages: _stmtPages.all(bookId),
    chapters: _stmtChapters.all(bookId),
    checkFor: (pageId) => (latest.has(pageId) ? _stmtCheck.get(latest.get(pageId)) : undefined),
    appliedFor: (pageId) => (applied.get(pageId) || []).map(id => _stmtApplied.get(id)).filter(Boolean),
  };
}

module.exports = { heatmapSource };
