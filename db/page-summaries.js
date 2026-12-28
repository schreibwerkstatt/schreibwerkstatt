'use strict';
// Inhaltsangaben je Abschnitt (`page_summaries`, docs/inhaltsangaben.md): eine
// nüchterne Angabe, was im Abschnitt geschieht — pro Buch, nicht pro User (sie gibt
// nur den Text wieder, wie der Embedding-Index). Geschrieben ausschliesslich vom Job
// routes/jobs/page-summaries.js; gelesen von list_chapters, Embedding-Index (Kind
// `summary`) und über lib/handlungsverlauf.js von Chats, Exposé, Finetune-Export, UI.
//
// Frische: `content_sig` ist die Signatur des Texts, den der Job zusammenfasste;
// `updated_at` ist der Stand des Abschnitts (`pages.updated_at`), den der Job dafür
// gelesen hat — nicht die Schreibzeit der Angabe. Ein Speichern während des KI-Calls
// liegt so nach der Angabe, sie gilt als veraltet und der Abschnitt bleibt Kandidat.
// Kandidaten für einen Lauf sind Abschnitte ohne Zeile oder mit `pages.updated_at`
// nach ihr; der Job vergleicht danach die Signatur und fasst nur wirklich geänderte
// Texte neu zusammen (ein Speichern ohne Textänderung kostet nichts).
//
// Marker-Zeilen (`inhalt = ''`) halten fest, dass es zu diesem Text keine Angabe
// gibt, damit er nicht in jedem Lauf wieder fällig wird: `model = 'empty'` (Abschnitt
// ohne Text) und `model = 'truncated'` (Antwort blieb auch mit erhöhtem Budget
// abgeschnitten). Kein Leser sieht sie; ändert sich der Text, ist der Abschnitt
// wieder Kandidat. Verglichen wird über julianday() — ms-genau und unabhängig davon,
// ob ein Stempel ISO+Z oder das alte «YYYY-MM-DD HH:MM:SS» trägt.

const { db } = require('./connection');
// Prepared Statements sitzen auf migrierten Tabellen — Migrationen vorher laufen lassen.
require('./migrations');
const { NOW_ISO_SQL } = require('./now');

const MARKER_MODELS = Object.freeze({ empty: 'empty', truncated: 'truncated' });
/** Vorsatz im Prompt für eine Angabe, deren Abschnitt seither gespeichert wurde. */
const STALE_MARK = '(veraltet) ';
const STALE_SQL = 'julianday(p.updated_at) > julianday(s.updated_at)';

const _selCandidates = db.prepare(`
  SELECT p.page_id, p.updated_at
    FROM pages p
    LEFT JOIN page_summaries s ON s.page_id = p.page_id
   WHERE p.book_id = ?
     AND (s.page_id IS NULL OR ${STALE_SQL})
`);

/** page_ids eines Buchs ohne Zeile oder mit Speichern danach. */
function listSummaryCandidates(bookId) {
  return _selCandidates.all(bookId).map(r => r.page_id);
}

/** Wie listSummaryCandidates, samt Stand (`pages.updated_at`) zum Lesezeitpunkt:
 *  Map page_id → updated_at. Der Job liest sie VOR dem Text und speichert den
 *  Stand als `updated_at` der Angabe. */
function listSummaryCandidateStamps(bookId) {
  return new Map(_selCandidates.all(bookId).map(r => [r.page_id, r.updated_at || null]));
}

const _selSigs = db.prepare('SELECT page_id, content_sig FROM page_summaries WHERE book_id = ?');
/** Map page_id → content_sig der vorhandenen Angaben eines Buchs. */
function summarySigs(bookId) {
  return new Map(_selSigs.all(bookId).map(r => [r.page_id, r.content_sig]));
}

const _upsert = db.prepare(`
  INSERT INTO page_summaries (page_id, book_id, content_sig, inhalt, model, created_at, updated_at)
  SELECT p.page_id, p.book_id, @content_sig, @inhalt, @model, ${NOW_ISO_SQL}, COALESCE(@source_updated_at, ${NOW_ISO_SQL})
    FROM pages p WHERE p.page_id = @page_id AND p.book_id = @book_id
  ON CONFLICT(page_id) DO UPDATE SET
    book_id = excluded.book_id, content_sig = excluded.content_sig, inhalt = excluded.inhalt,
    model = excluded.model, updated_at = excluded.updated_at
`);
/** Angabe (oder Marker mit `inhalt: ''`) schreiben. `sourceUpdatedAt` = Stand des
 *  Abschnitts beim Lesen (listSummaryCandidateStamps); ohne ihn die Schreibzeit.
 *  Der Buch-Guard im SELECT verwirft eine Seite, die während des Laufs gelöscht oder
 *  in ein anderes Buch verschoben wurde. Rückgabe: geschrieben? */
function upsertSummary({ pageId, bookId, contentSig, inhalt, model, sourceUpdatedAt = null }) {
  return _upsert.run({
    page_id: pageId, book_id: bookId, content_sig: contentSig, inhalt, model,
    source_updated_at: sourceUpdatedAt || null,
  }).changes > 0;
}

const _touch = db.prepare(`UPDATE page_summaries SET updated_at = COALESCE(?, ${NOW_ISO_SQL}) WHERE page_id = ? AND content_sig = ?`);
/** Text unverändert (gleiche Signatur) → nur den Stand nachziehen, damit der
 *  Abschnitt kein Kandidat mehr ist. */
function touchSummary(pageId, contentSig, sourceUpdatedAt = null) {
  return _touch.run(sourceUpdatedAt || null, pageId, contentSig).changes > 0;
}

const _selSummaries = db.prepare(`
  SELECT s.page_id, s.inhalt, s.model,
         CASE WHEN ${STALE_SQL} THEN 1 ELSE 0 END AS stale
    FROM page_summaries s
    JOIN pages p ON p.page_id = s.page_id
   WHERE s.book_id = ? AND s.inhalt <> ''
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
const _selTexts = db.prepare("SELECT page_id, inhalt FROM page_summaries WHERE book_id = ? AND inhalt <> ''");

const _count = db.prepare("SELECT COUNT(*) AS n FROM page_summaries WHERE book_id = ? AND inhalt <> ''");
function countSummaries(bookId) { return _count.get(bookId).n; }

const _coverage = db.prepare(`
  SELECT SUM(CASE WHEN s.model = '${MARKER_MODELS.empty}' AND NOT (${STALE_SQL}) THEN 0 ELSE 1 END) AS total,
         SUM(CASE WHEN s.inhalt <> '' THEN 1 ELSE 0 END) AS done,
         SUM(CASE WHEN s.page_id IS NULL OR ${STALE_SQL} THEN 1 ELSE 0 END) AS pending
    FROM pages p
    LEFT JOIN page_summaries s ON s.page_id = p.page_id
   WHERE p.book_id = ?
`);
/** Stand für die Such-Karte: { total, done, pending }. total = Abschnitte mit Text
 *  (ein leerer zählt, bis ein Lauf ihn gesehen hat); done = mit Angabe; pending =
 *  ohne Zeile oder seither gespeichert. Ein abgeschnittener Abschnitt (Marker
 *  `truncated`) zählt in total, aber weder als erledigt noch als fällig. */
function summaryCoverage(bookId) {
  const r = _coverage.get(bookId) || {};
  return { total: r.total || 0, done: r.done || 0, pending: r.pending || 0 };
}

module.exports = {
  MARKER_MODELS, STALE_MARK,
  listSummaryCandidates, listSummaryCandidateStamps, summarySigs, upsertSummary, touchSummary,
  summaryMap, listSummaryTexts, countSummaries, summaryCoverage,
};
