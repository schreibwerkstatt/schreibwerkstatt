'use strict';
// Lese-Lookups auf `pages`/`chapters` für Route- und Job-Handler, die zur
// Lesezeit einen Seiten-/Kapitelnamen oder eine Zuordnung brauchen — auch als
// Namens-JOIN einer abgeleiteten Tabelle (Muster db/sources/citations.js#
// listSourceCitations). Handler fassen `pages`/`chapters`/`books` nie selbst an
// (CLAUDE.md „Content-Store-Facade als einziger Eintrittspunkt"); was nicht über
// die Facade läuft, weil es nur ein Name oder eine ID ist, liegt hier.
//
// Rein lesend. Schreibpfade auf Buchinhalte gehören in lib/content-store.

const { db } = require('./connection');
const { listWorldFacts } = require('./world-facts');
// «Aktive Figur» (stale = 0) — SSoT für jeden Lesepfad, der Figuren-Daten in einen
// KI-Kontext reicht: Ereignisse einer ausgemusterten Figur fallen mit ihr.
const { activeFigureSql } = require('./figures/active');
const { chapterNameMap } = require('./write-helpers');

function _inClause(ids) {
  return { sql: `(${ids.map(() => '?').join(',')})`, values: ids };
}

// ── Kapitel ─────────────────────────────────────────────────────────────────

const _stmtChaptersForBook = db.prepare(`
  SELECT chapter_id, chapter_name, parent_chapter_id, position
    FROM chapters
   WHERE book_id = ?
   ORDER BY position
`);

/** Kapitel eines Buchs in Leserichtung (position), mit Elternzeiger. */
function listChaptersForBook(bookId) {
  return _stmtChaptersForBook.all(bookId);
}

/** Kapitelname → chapter_id eines Buchs (für Namens-Auflösung von KI-Befunden).
 *  Mehrdeutige Namen fehlen (write-helpers.js#chapterNameMap). */
function chapterIdsByName(bookId) {
  return chapterNameMap(listChaptersForBook(bookId));
}

// ── Seiten ──────────────────────────────────────────────────────────────────

const _stmtPageNamesForBook = db.prepare('SELECT page_id, page_name, chapter_id, updated_at FROM pages WHERE book_id = ?');

/** Alle Seiten eines Buchs als { page_id, page_name, chapter_id, updated_at } (Metadaten, kein Inhalt). */
function listPageNamesForBook(bookId) {
  return _stmtPageNamesForBook.all(bookId);
}

const _stmtPageTitle = db.prepare('SELECT page_name AS title, book_id FROM pages WHERE page_id = ?');

/** `{ title, book_id }` einer Seite oder null (gelöscht). */
function pageTitle(pageId) {
  return _stmtPageTitle.get(pageId) || null;
}

/** preview_text je Seite (Map page_id → Text, '' wenn leer). */
function pagePreviewTexts(pageIds) {
  if (!pageIds.length) return new Map();
  const { sql, values } = _inClause(pageIds);
  const rows = db.prepare(`SELECT page_id, preview_text FROM pages WHERE page_id IN ${sql}`).all(...values);
  return new Map(rows.map(r => [r.page_id, r.preview_text || '']));
}

/** Kapitel je Seite (nur Seiten MIT Kapitel): Map page_id → { chapter_id, chapter_name }. */
function pageChapters(pageIds) {
  if (!pageIds.length) return new Map();
  const { sql, values } = _inClause(pageIds);
  const rows = db.prepare(`
    SELECT p.page_id, p.chapter_id, c.chapter_name
      FROM pages p
      JOIN chapters c ON c.chapter_id = p.chapter_id
     WHERE p.page_id IN ${sql}
  `).all(...values);
  return new Map(rows.map(r => [r.page_id, { chapter_id: r.chapter_id, chapter_name: r.chapter_name }]));
}

// ── Namens-JOINs abgeleiteter Tabellen ─────────────────────────────────────

/** Figuren-Ereignisse der aktiven Figuren eines Buchs mit Figur- und Kapitelname (Plot-KI-Kontext). */
function listFigureEventsWithNames(bookId, userEmail, limit) {
  return db.prepare(`
    SELECT fe.datum, fe.ereignis, fe.typ, f.name AS figur, c.chapter_name AS kapitel
      FROM figure_events fe
      JOIN figures f ON f.id = fe.figure_id
      LEFT JOIN chapters c ON c.chapter_id = fe.chapter_id
     WHERE f.book_id = ? AND f.user_email = ? AND ${activeFigureSql('f')}
     ORDER BY fe.sort_order, fe.id
     LIMIT ?
  `).all(bookId, userEmail, limit);
}

/** Szenen eines Buchs mit Kapitelname (Plot-KI-Kontext). */
function listScenesWithChapterNames(bookId, userEmail, limit, { excludeStale = false } = {}) {
  return db.prepare(`
    SELECT fs.id, fs.titel, fs.chapter_id, c.chapter_name AS kapitel
      FROM figure_scenes fs
      LEFT JOIN chapters c ON c.chapter_id = fs.chapter_id
     WHERE fs.book_id = ? AND fs.user_email = ?
       ${excludeStale ? 'AND fs.stale = 0' : ''}
     ORDER BY fs.sort_order, fs.id
     LIMIT ?
  `).all(bookId, userEmail, limit);
}

/** Kapitel-Bezüge von Songs mit Kapitelname, häufigste zuerst. */
function listSongChaptersWithNames(songIds) {
  if (!songIds.length) return [];
  const { sql, values } = _inClause(songIds);
  return db.prepare(`
    SELECT sc.song_id, sc.chapter_id, c.chapter_name, sc.haeufigkeit
      FROM song_chapters sc
      LEFT JOIN chapters c ON c.chapter_id = sc.chapter_id
     WHERE sc.song_id IN ${sql}
     ORDER BY sc.haeufigkeit DESC
  `).all(...values);
}

/** Löst eine «erste Erwähnung» (laut Extraktions-Schema Kapitel- ODER Abschnittsname)
 *  gegen die heutigen Kapitelnamen des Buchs auf: liefert eine Funktion name → chapter_id
 *  oder null. Nur eindeutige Namen (chapterNameMap); die Kapitel werden erst beim ersten
 *  Aufruf gelesen. Geteilt von Songs und Orten, deren Lesepfad ohne Abschnitts-Treffer
 *  einen Kapitel-Verweis statt Rohtext liefert. */
function firstMentionChapterResolver(bookId) {
  let map = null;
  return (name) => {
    if (!name) return null;
    map ??= chapterIdsByName(bookId);
    return Object.hasOwn(map, name) ? map[name] : null;
  };
}

/** Welt-Fakten der Kategorien `kategorien` mit Kapitelname, eine Zeile je
 *  Fakt-Kapitel-Bezug (Fakten ohne Kapitel mit chapter_name NULL). Dünne Hülle um
 *  den SSoT-Lesepfad db/world-facts.js#listWorldFacts — nur für Konsumenten, die
 *  die flache Bridge-Form erwarten (Faktencheck-Kandidaten). */
function listWorldFactsWithChapterNames(bookId, userEmail, kategorien) {
  if (!kategorien.length) return [];
  return listWorldFacts(bookId, userEmail, { kategorien }).flatMap(f =>
    (f.kapitel.length ? f.kapitel : [null]).map(chapter_name => ({
      id: f.id, kategorie: f.kategorie, subjekt: f.subjekt, fakt: f.fakt, chapter_name,
    })));
}

// ── Attribut-Widerspruchs-Detektor (F4, routes/jobs/komplett/attribute-check.js) ──

/** Tod-Ereignisse der aktiven Figuren eines Buchs mit Figur- und Kapitelname. Nur Ereignisse
 *  MIT Kapitel (inner JOIN) — ohne Kapitel lässt sich kein „später" bestimmen. */
function listFigureDeathsWithChapterNames(bookId, userEmail) {
  return db.prepare(`
    SELECT fe.figure_id, f.name AS fig_name, fe.ereignis, fe.chapter_id, fe.page_id, c.chapter_name
      FROM figure_events fe
      JOIN figures f ON f.id = fe.figure_id
      JOIN chapters c ON c.chapter_id = fe.chapter_id
     WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')} AND fe.subtyp = 'tod'
     ORDER BY fe.sort_order, fe.id
  `).all(bookId, userEmail);
}

const _stmtFigureScenesWithChapter = db.prepare(`
  SELECT fs.titel, fs.kommentar, fs.chapter_id, fs.page_id, c.chapter_name
    FROM scene_figures sf
    JOIN figure_scenes fs ON fs.id = sf.scene_id
    JOIN chapters c ON c.chapter_id = fs.chapter_id
   WHERE sf.figure_id = ? AND fs.stale = 0
   ORDER BY fs.sort_order, fs.id
`);

/** Nicht-veraltete Szenen, in denen eine Figur mitwirkt, mit Kapitelname (nur Szenen MIT Kapitel). */
function listFigureScenesWithChapterNames(figureId) {
  return _stmtFigureScenesWithChapter.all(figureId);
}

/** Sicher datierte Geburt-/Tod-Ereignisse der aktiven Figuren eines Buchs mit Figur- und
 *  Kapitelname (Kapitel optional → chapter_name NULL). */
function listDatedLifeEventsWithChapterNames(bookId, userEmail) {
  return db.prepare(`
    SELECT fe.figure_id, f.name AS fig_name, fe.subtyp, fe.datum_year AS year, fe.ereignis, c.chapter_name
      FROM figure_events fe
      JOIN figures f ON f.id = fe.figure_id
      LEFT JOIN chapters c ON c.chapter_id = fe.chapter_id
     WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')} AND fe.datum_unsicher = 0
       AND fe.datum_year IS NOT NULL AND fe.subtyp IN ('geburt','tod')
     ORDER BY fe.sort_order, fe.id
  `).all(bookId, userEmail);
}

module.exports = {
  listChaptersForBook,
  chapterIdsByName,
  listPageNamesForBook,
  pageTitle,
  pagePreviewTexts,
  pageChapters,
  listFigureEventsWithNames,
  listScenesWithChapterNames,
  listSongChaptersWithNames,
  firstMentionChapterResolver,
  listWorldFactsWithChapterNames,
  listFigureDeathsWithChapterNames,
  listFigureScenesWithChapterNames,
  listDatedLifeEventsWithChapterNames,
};
