'use strict';
// Lesepfad der Stil-Karte. Eigenes db/-Modul, weil die Aggregation Kapitelnamen
// zur Lesezeit braucht: der Namens-JOIN auf `pages`/`chapters` gehoert laut
// CLAUDE.md („Content-Store-Facade als einziger Eintrittspunkt") nicht in den
// Route-Handler, sondern hierher — Muster db/lektorat-heatmap.js#loadHeatmapRows.
//
// Rein lesend, kein Schreibpfad (`page_stats` fuellt lib/page-index.js ueber den
// Sync). Die Verdichtung selbst ist pure und liegt in
// [lib/stil-heatmap.js](../lib/stil-heatmap.js).
//
// Zwei Abfragen mit unterschiedlichem Zuschnitt, und das ist der Punkt:
// `loadStyleRows` laesst `style_samples` bewusst WEG. Die Spalte traegt pro Seite
// bis zu 15 Beispielsaetze; bei einem Buch mit tausenden Seiten ist sie der
// groesste Posten der Antwort, gebraucht wird davon aber immer nur eine
// aufgeklappte Zelle. Die holt `loadStyleSamples` fuer genau ein Kapitel nach.

const { db } = require('./connection');

// Reihenfolge = Leserichtung. Sie traegt zusammen mit der Reihenfolge innerhalb
// von `sentence_lens` den Satzrhythmus und darf nicht umsortiert werden.
// Leserichtung heisst `chapters.position` + `pages.position` (materialisiert von
// db/book-order.js), NICHT die IDs: die sind Anlage-Reihenfolge und weichen ab,
// sobald im Buchorganizer umsortiert wurde — der Rhythmus beschriebe dann eine
// Satzfolge, die so nicht im Buch steht. Wie die Fehler-Heatmap
// (lib/fehler-heatmap.js): Kapitel ohne position hinten nach ID, Seiten ohne
// Kapitel ganz am Ende. `c.chapter_id` statt `p.chapter_id`: zeigt ein Abschnitt
// auf ein Kapitel, das es nicht (mehr) gibt, faellt er unter „ohne Kapitel" statt
// eine namenlose Zeile zu bilden (wie db/lektorat-heatmap.js).
// `page_updated_at` + `metrics_src`: veraltet ist ein Abschnitt, dessen Stil-Werte
// einen anderen Stand gemessen haben (lib/page-style-index.js).
const _stmtRows = db.prepare(`
  SELECT ps.page_id, c.chapter_id, c.chapter_name,
         ps.words, ps.chars, ps.dialog_chars,
         ps.filler_count, ps.passive_count, ps.adverb_count,
         ps.avg_sentence_len, ps.sentence_len_p90, ps.repetition_data,
         ps.lix, ps.flesch_de, ps.metrics_version, ps.metrics_at, ps.metrics_src,
         COALESCE(p.local_updated_at, p.updated_at) AS page_updated_at,
         ps.sentence_lens, ps.opener_counts, ps.pronoun_counts
  FROM page_stats ps
  JOIN pages p ON p.page_id = ps.page_id
  LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
  WHERE ps.book_id = ?
  ORDER BY (c.chapter_id IS NULL), (c.position IS NULL), c.position, c.chapter_id,
           p.position, p.page_id
`);

// Drilldown einer Zeile: nur die Spalten, die das Detail-Panel braucht. Eine
// Zeile ist ein Kapitel samt Unterkapiteln (lib/chapter-rollup.js), darum eine
// Liste von Kapitel-IDs.
const _stmtSamplesChapters = db.prepare(`
  SELECT ps.page_id, p.page_name,
         ps.filler_count, ps.passive_count, ps.adverb_count,
         ps.repetition_data, ps.style_samples
  FROM page_stats ps
  JOIN pages p ON p.page_id = ps.page_id
  WHERE ps.book_id = ? AND p.chapter_id IN (SELECT value FROM json_each(?))
  ORDER BY p.position, p.page_id
`);

// Gegenstueck fuer Seiten ohne (existierendes) Kapitel — dieselbe Zuordnung wie
// die Zeile „ohne Kapitel" in _stmtRows.
const _stmtSamplesUncat = db.prepare(`
  SELECT ps.page_id, p.page_name,
         ps.filler_count, ps.passive_count, ps.adverb_count,
         ps.repetition_data, ps.style_samples
  FROM page_stats ps
  JOIN pages p ON p.page_id = ps.page_id
  LEFT JOIN chapters c ON c.chapter_id = p.chapter_id AND c.book_id = p.book_id
  WHERE ps.book_id = ? AND c.chapter_id IS NULL
  ORDER BY p.position, p.page_id
`);

// Gliederung des Buchs fuer die Baum-Zeilen (lib/chapter-rollup.js).
const _stmtChapters = db.prepare(`
  SELECT chapter_id, chapter_name, parent_chapter_id, position
  FROM chapters WHERE book_id = ?
`);

const _stmtChapterName = db.prepare(
  'SELECT chapter_name FROM chapters WHERE chapter_id = ? AND book_id = ?');

/** Alle Stil-Zeilen eines Buchs — ohne Beispielsaetze. */
function loadStyleRows(bookId) {
  return _stmtRows.all(bookId);
}

/** Beispielsaetze der Seiten einer Kapitelmenge (Kapitel samt Unterkapiteln;
 *  eine einzelne ID meint nur dieses Kapitel). `null` = ohne Kapitel. */
function loadStyleSamples(bookId, chapterIds) {
  if (chapterIds == null) return _stmtSamplesUncat.all(bookId);
  const ids = (Array.isArray(chapterIds) ? chapterIds : [chapterIds]).map(Number);
  return _stmtSamplesChapters.all(bookId, JSON.stringify(ids));
}

/** Alle Kapitel des Buchs mit Elternkapitel und Position. */
function loadChapterList(bookId) {
  return _stmtChapters.all(bookId);
}

/** Kapitelname fuer die Ueberschrift des Detail-Panels (null = ohne Kapitel). */
function chapterNameOf(bookId, chapterId) {
  if (chapterId == null) return null;
  const row = _stmtChapterName.get(chapterId, bookId);
  return row?.chapter_name || null;
}

module.exports = { loadStyleRows, loadStyleSamples, loadChapterList, chapterNameOf };
