'use strict';
// Inhaltsangaben je Abschnitt (`page_summaries`, docs/inhaltsangaben.md): eine
// nüchterne Angabe, was im Abschnitt geschieht — pro Buch, nicht pro User (sie gibt
// nur den Text wieder, wie der Embedding-Index). Geschrieben ausschliesslich vom Job
// routes/jobs/page-summaries.js; gelesen von list_chapters, Embedding-Index (Kind
// `summary`) und über lib/handlungsverlauf.js von Chats, Exposé, Finetune-Export, UI.
//
// Frische: `content_sig` ist die Signatur des Texts, den der Job zusammenfasste.
// Kandidaten für einen Lauf sind Abschnitte ohne Angabe oder mit `updated_at` nach
// der Angabe; der Job vergleicht danach die Signatur und fasst nur wirklich
// geänderte Texte neu zusammen (ein Speichern ohne Textänderung kostet nichts).

const { db } = require('./connection');
// Prepared Statements sitzen auf migrierten Tabellen — Migrationen vorher laufen lassen.
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

const _selCandidates = db.prepare(`
  SELECT p.page_id
    FROM pages p
    LEFT JOIN page_summaries s ON s.page_id = p.page_id
   WHERE p.book_id = ?
     AND (s.page_id IS NULL OR datetime(p.updated_at) > datetime(s.updated_at))
`);

/** page_ids eines Buchs ohne Inhaltsangabe oder mit Text-Speichern danach. */
function listSummaryCandidates(bookId) {
  return _selCandidates.all(bookId).map(r => r.page_id);
}

const _selSigs = db.prepare('SELECT page_id, content_sig FROM page_summaries WHERE book_id = ?');
/** Map page_id → content_sig der vorhandenen Angaben eines Buchs. */
function summarySigs(bookId) {
  return new Map(_selSigs.all(bookId).map(r => [r.page_id, r.content_sig]));
}

const _upsert = db.prepare(`
  INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
  SELECT p.page_id, p.book_id, @content_sig, @inhalt, @model, ${NOW_ISO_SQL}, ${NOW_ISO_SQL}
    FROM pages p WHERE p.page_id = @page_id AND p.book_id = @book_id
  ON CONFLICT(page_id) DO UPDATE SET
    book_id = excluded.book_id, content_sig = excluded.content_sig, inhalt = excluded.inhalt,
    model = excluded.model, updated_at = excluded.updated_at
`);
/** Angabe schreiben. Der Buch-Guard im SELECT verwirft eine Seite, die während des
 *  Laufs gelöscht oder in ein anderes Buch verschoben wurde. Rückgabe: geschrieben? */
function upsertSummary({ pageId, bookId, contentSig, inhalt, model }) {
  return _upsert.run({ page_id: pageId, book_id: bookId, content_sig: contentSig, inhalt, model }).changes > 0;
}

const _touch = db.prepare(`UPDATE page_summaries SET updated_at = ${NOW_ISO_SQL} WHERE page_id = ? AND content_sig = ?`);
/** Text unverändert (gleiche Signatur) → nur den Stempel nachziehen, damit der
 *  Abschnitt kein Kandidat mehr ist. */
function touchSummary(pageId, contentSig) {
  return _touch.run(pageId, contentSig).changes > 0;
}

const _del = db.prepare('DELETE FROM page_summaries WHERE page_id = ?');
/** Angabe entfernen (Abschnitt ist leer geworden). */
function deleteSummary(pageId) {
  return _del.run(pageId).changes > 0;
}

const _selSummaries = db.prepare(`
  SELECT s.page_id, s.inhalt, s.model,
         CASE WHEN datetime(p.updated_at) > datetime(s.updated_at) THEN 1 ELSE 0 END AS stale
    FROM page_summaries s
    JOIN pages p ON p.page_id = s.page_id
   WHERE s.book_id = ?
`);
/** Map page_id → { inhalt, stale, verbatim? } der Angaben eines Buchs (Reihenfolge
 *  legt der Aufrufer über die Gliederung fest). `stale` = Text seit der Angabe
 *  gespeichert; `verbatim` = kurzer Abschnitt, die Angabe IST sein Text. */
function summaryMap(bookId) {
  return new Map(_selSummaries.all(bookId).map(r => [r.page_id, {
    inhalt: r.inhalt, stale: !!r.stale, ...(r.model === 'verbatim' ? { verbatim: true } : {}),
  }]));
}

/** Für den Embedding-Index: [{ id: page_id, text: inhalt }]. */
function listSummaryTexts(bookId) {
  return _selTexts.all(bookId).map(r => ({ id: r.page_id, text: r.inhalt }));
}
const _selTexts = db.prepare('SELECT page_id, inhalt FROM page_summaries WHERE book_id = ?');

const _count = db.prepare('SELECT COUNT(*) AS n FROM page_summaries WHERE book_id = ?');
function countSummaries(bookId) { return _count.get(bookId).n; }

const _coverage = db.prepare(`
  SELECT COUNT(*) AS total,
         SUM(CASE WHEN s.page_id IS NOT NULL THEN 1 ELSE 0 END) AS done,
         SUM(CASE WHEN s.page_id IS NULL OR datetime(p.updated_at) > datetime(s.updated_at) THEN 1 ELSE 0 END) AS pending
    FROM pages p
    LEFT JOIN page_summaries s ON s.page_id = p.page_id
   WHERE p.book_id = ?
`);
/** Stand für die Such-Karte: { total, done, pending } (pending = ohne Angabe oder
 *  seither gespeichert; leere Abschnitte zählen mit, bis ein Lauf sie sieht). */
function summaryCoverage(bookId) {
  const r = _coverage.get(bookId) || {};
  return { total: r.total || 0, done: r.done || 0, pending: r.pending || 0 };
}

module.exports = {
  listSummaryCandidates, summarySigs, upsertSummary, touchSummary, deleteSummary,
  summaryMap, listSummaryTexts, countSummaries, summaryCoverage,
};
