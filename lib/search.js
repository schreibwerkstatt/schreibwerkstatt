'use strict';
// SQLite-FTS5-Volltextsuche.
//
// Single Entry Point fuer Index-Mutationen + Query. Konsumenten rufen
// `upsertPage(pageId)` / `upsertChapter(chapterId)` / `upsertBookMeta(bookId)` /
// `upsertFigure(figureId)` / `upsertLocation(locId)` / `upsertScene(sceneId)` /
// `upsertIdea(ideaId)` / `upsertBeat(beatId)` / `upsertResearch(itemId)` auf — die Funktion liest die aktuelle Row aus der DB
// und schreibt sie in beide FTS5-Tabellen (Haupt-Index + Title-Trigram).
//
// HTML-Felder laufen durch htmlToIndexText (lib/search/index-text.js).
//
// Failures werden als warn geloggt, niemals geworfen — Index-Schreiber sind
// Side-Effects der eigentlichen Mutation; ein Search-Fehler darf den Save
// nicht abbrechen.

const { db } = require('../db/connection');
const { NOW_ISO_SQL } = require('../db/now');
const logger = require('../logger');
const { htmlToPlainText } = require('./html-text');

const htmlToText = htmlToPlainText;

// Version der Index-Normalisierung (htmlToIndexText, Tokenizer-Annahmen). Steht
// sie in search_meta anders, baut reindexIfNeeded den Index beim Boot neu auf —
// eine Aenderung an der Normalisierung zieht diese Zahl hoch, keine Migration.
const INDEX_VERSION = '2';

// Index-Text der HTML-Felder (Inline-Tags, weiches Trennzeichen): lib/search/index-text.js.
const { htmlToIndexText } = require('./search/index-text');
// Verwaiste Indexzeilen nach FK-CASCADE-Loeschwegen: lib/search/prune.js.
const { pruneOrphans: _pruneOrphans } = require('./search/prune');
const { refreshKindsForBook } = require('./search/refresh-kinds');
const { qMarks } = require('./validate');
const { runStepsPaced } = require('./yield-loop');

// bm25-Gewichte gelten je Spalte in Tabellenreihenfolge, die UNINDEXED-Spalten
// (kind, entity_id, book_id, user_email) eingeschlossen: Titel 5×, Text 1×.
const _BM25 = 'bm25(search_index, 0.0, 0.0, 0.0, 0.0, 5.0, 1.0)';

const VALID_KINDS = new Set([
  'book', 'chapter', 'page', 'figure', 'location', 'scene', 'idea', 'song', 'research', 'beat',
]);

// Daten PRO USER (`user_email` in der Quelltabelle): ein Co-Autor sieht im
// selben Buch nur seine eigenen. query() filtert diese Arten mit Option `user`.
// Recherche ist buch-geteilt, Buch/Kapitel/Abschnitt sowieso.
const USER_KINDS = new Set(['figure', 'location', 'scene', 'idea', 'song', 'beat']);

// Die rowid leitet sich aus (kind, entity_id) ab: Upsert und Remove loeschen per
// rowid-Lookup statt per Vollscan ueber die UNINDEXED-Spalten (FTS5 hat auf
// ihnen keinen Index). Der Code einer Art ist eine Persistenz-Konstante —
// aendern nur zusammen mit einem Reindex.
const _KIND_CODE = {
  book: 1, chapter: 2, page: 3, figure: 4, location: 5, scene: 6, idea: 7, song: 8, research: 9,
  beat: 10,
};
const _ROWID_SPAN = 2 ** 40;
function _rowid(kind, entityId) {
  const id = Number(entityId);
  if (!Number.isInteger(id) || id < 0 || id >= _ROWID_SPAN) throw new Error(`searchIndex: invalid entity_id "${entityId}"`);
  return _KIND_CODE[kind] * _ROWID_SPAN + id;
}

const _delIndex = db.prepare('DELETE FROM search_index WHERE rowid = ?');
const _delTrigram = db.prepare('DELETE FROM search_trigram WHERE rowid = ?');
const _insIndex = db.prepare(`
  INSERT INTO search_index (rowid, kind, entity_id, book_id, user_email, title, body)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const _insTrigram = db.prepare(`
  INSERT INTO search_trigram (rowid, kind, entity_id, book_id, user_email, title)
  VALUES (?, ?, ?, ?, ?, ?)
`);

// Statement-Cache: jedes SQL einmal vorbereiten statt pro Aufruf (reindexAll
// ruft die _upsert*-Helfer pro Entitaet). Lazy, damit der Modul-Import nicht
// an Tabellen haengt, die erst eine spaetere Migration anlegt.
const _stmtCache = new Map();
function _q(sql) {
  let st = _stmtCache.get(sql);
  if (!st) { st = db.prepare(sql); _stmtCache.set(sql, st); }
  return st;
}

// DELETE + INSERT in einer Transaktion: ein Fehler zwischen beiden liesse den
// Eintrag sonst verschwunden statt aktualisiert zurueck. Innerhalb einer
// aeusseren Transaktion (reindexAll) wird daraus ein Savepoint.
const _writeRow = db.transaction(function _writeRowTx(kind, entityId, bookId, userEmail, title, body) {
  if (!VALID_KINDS.has(kind)) throw new Error(`searchIndex: invalid kind "${kind}"`);
  const rowid = _rowid(kind, entityId);
  _delIndex.run(rowid);
  _delTrigram.run(rowid);
  const cleanTitle = (title || '').toString().trim();
  const cleanBody = (body || '').toString();
  if (!cleanTitle && !cleanBody) return;
  const user = USER_KINDS.has(kind) ? (userEmail || null) : null;
  _insIndex.run(rowid, kind, entityId, bookId || null, user, cleanTitle, cleanBody);
  if (cleanTitle) {
    _insTrigram.run(rowid, kind, entityId, bookId || null, user, cleanTitle);
  }
});

function _safe(fn, label) {
  return function (...args) {
    try { return fn(...args); }
    catch (e) {
      logger.warn(`searchIndex.${label}(${args.join(',')}) fehlgeschlagen: ${e.message}`);
      return null;
    }
  };
}

function remove(kind, entityId) {
  if (!VALID_KINDS.has(kind)) return;
  const rowid = _rowid(kind, entityId);
  _delIndex.run(rowid);
  _delTrigram.run(rowid);
}

function _upsertPage(pageId) {
  const r = _q(
    'SELECT page_id, book_id, page_name, body_html FROM pages WHERE page_id = ?'
  ).get(pageId);
  if (!r) { remove('page', pageId); return; }
  _writeRow('page', pageId, r.book_id, null, r.page_name || '', htmlToIndexText(r.body_html));
}

function _upsertChapter(chapterId) {
  const r = _q(
    'SELECT chapter_id, book_id, chapter_name FROM chapters WHERE chapter_id = ?'
  ).get(chapterId);
  if (!r) { remove('chapter', chapterId); return; }
  _writeRow('chapter', chapterId, r.book_id, null, r.chapter_name || '', '');
}

function _upsertBookMeta(bookId) {
  const r = _q(
    `SELECT b.book_id, b.name, bp.description
       FROM books b LEFT JOIN book_publication bp ON bp.book_id = b.book_id
      WHERE b.book_id = ?`
  ).get(bookId);
  if (!r) { remove('book', bookId); return; }
  _writeRow('book', bookId, bookId, null, r.name || '', htmlToIndexText(r.description));
}

function _upsertFigure(figureId) {
  const r = _q(
    'SELECT id, book_id, user_email, name, beschreibung FROM figures WHERE id = ?'
  ).get(figureId);
  if (!r) { remove('figure', figureId); return; }
  _writeRow('figure', figureId, r.book_id, r.user_email, r.name || '', r.beschreibung || '');
}

function _upsertLocation(locId) {
  const r = _q(
    'SELECT id, book_id, user_email, name, beschreibung FROM locations WHERE id = ?'
  ).get(locId);
  if (!r) { remove('location', locId); return; }
  _writeRow('location', locId, r.book_id, r.user_email, r.name || '', r.beschreibung || '');
}

function _upsertSong(songId) {
  const r = _q(
    'SELECT id, book_id, user_email, titel, interpret, beschreibung FROM songs WHERE id = ?'
  ).get(songId);
  if (!r) { remove('song', songId); return; }
  const title = [r.titel, r.interpret].filter(Boolean).join(' — ');
  _writeRow('song', songId, r.book_id, r.user_email, title, r.beschreibung || '');
}

function _upsertScene(sceneId) {
  const r = _q(
    'SELECT id, book_id, user_email, titel, kommentar FROM figure_scenes WHERE id = ?'
  ).get(sceneId);
  if (!r) { remove('scene', sceneId); return; }
  _writeRow('scene', sceneId, r.book_id, r.user_email, r.titel || '', r.kommentar || '');
}

function _upsertIdea(ideaId) {
  const r = _q(
    'SELECT id, book_id, user_email, content FROM ideen WHERE id = ?'
  ).get(ideaId);
  if (!r) { remove('idea', ideaId); return; }
  // ideen.content ist Plain-Text. Erste Zeile als Titel, damit Trigram-Index +
  // bm25-title-Boost greifen.
  const text = (r.content || '').toString();
  const firstLine = text.split('\n')[0] || '';
  const title = firstLine.slice(0, 120);
  _writeRow('idea', ideaId, r.book_id, r.user_email, title, text);
}

// Plot-Beat: Titel + Beschreibung (Plain-Text), Daten pro User wie das Board.
function _upsertBeat(beatId) {
  const r = _q(
    'SELECT id, book_id, user_email, titel, beschreibung FROM plot_beats WHERE id = ?'
  ).get(beatId);
  if (!r) { remove('beat', beatId); return; }
  _writeRow('beat', beatId, r.book_id, r.user_email, r.titel || '', r.beschreibung || '');
}

// Alle Eintraege einer Art eines Buchs aus der Quelltabelle neu aufbauen —
// nach Massen-Schreibwegen ohne Einzel-Upsert (Import eines .swbook).
const _REBUILD_SOURCES = {
  idea: ['SELECT id FROM ideen WHERE book_id = ?', (id) => _upsertIdea(id)],
  beat: ['SELECT id FROM plot_beats WHERE book_id = ?', (id) => _upsertBeat(id)],
};
function _rebuildKindForBook(kind, bookId) {
  const src = _REBUILD_SOURCES[kind];
  if (!src) throw new Error(`searchIndex: kein Neuaufbau fuer "${kind}"`);
  db.transaction(() => {
    _removeKindForBook(kind, bookId);
    for (const r of _q(src[0]).all(bookId)) src[1](r.id);
  })();
}

function _upsertResearch(itemId) {
  const r = _q(
    'SELECT id, book_id, kind, title, body, source, doc_name, doc_text FROM research_items WHERE id = ?'
  ).get(itemId);
  if (!r) { remove('research', itemId); return; }
  // URLs (mit optionalem Label) als eigene Kind-Tabelle indizieren.
  const urlText = _q('SELECT url, label FROM research_item_urls WHERE item_id = ? ORDER BY position, id')
    .all(itemId).map(u => [u.label, u.url].filter(Boolean).join(' ')).join('\n');
  // Plain-Text-Felder inkl. extrahiertem Dokument-Text. Titel-Fallback: erste
  // Body-Zeile bzw. Dokumentname (fuer Trigram + bm25-Boost).
  const body = [r.body, urlText, r.source, r.doc_name, r.doc_text].filter(Boolean).join('\n');
  const firstLine = (r.body || '').toString().split('\n')[0] || '';
  const title = (r.title && r.title.trim())
    ? r.title.trim()
    : (firstLine || r.doc_name || '').slice(0, 120);
  _writeRow('research', itemId, r.book_id, null, title, body);
}

// Buch-Loeschung: FTS5 unterstuetzt keine FKs/CASCADE — Caller ruft das nach
// books-DELETE.
function _removeAllForBook(bookId) {
  _q('DELETE FROM search_index WHERE book_id = ?').run(bookId);
  _q('DELETE FROM search_trigram WHERE book_id = ?').run(bookId);
}

// Alle Eintraege einer Art eines Buchs droppen, vor einem synchronen Neuaufbau.
// Ein Job nimmt stattdessen refreshKindsForBook (lib/search/refresh-kinds.js).
function _removeKindForBook(kind, bookId) {
  if (!VALID_KINDS.has(kind)) return;
  _q('DELETE FROM search_index WHERE kind = ? AND book_id = ?').run(kind, bookId);
  _q('DELETE FROM search_trigram WHERE kind = ? AND book_id = ?').run(kind, bookId);
}

function _setMeta(key, value) {
  _q(`
    INSERT INTO search_meta (key, value, updated_at)
    VALUES (?, ?, ${NOW_ISO_SQL})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value);
}

function _getMeta(key) {
  const r = _q('SELECT value FROM search_meta WHERE key = ?').get(key);
  return r?.value ?? null;
}

// Eine Transaktion ueber den ganzen Neuaufbau: bei tausenden Entitaeten sonst
// ein fsync pro Zeile, und eine abgebrochene Runde hinterliesse einen halb
// geleerten Index.
function reindexAll() {
  return db.transaction(_reindexAllTx)();
}

function _reindexAllTx() {
  const t0 = Date.now();
  _q('DELETE FROM search_index').run();
  _q('DELETE FROM search_trigram').run();
  const counts = { book: 0, chapter: 0, page: 0, figure: 0, location: 0, scene: 0, idea: 0, song: 0, research: 0, beat: 0 };
  for (const r of _q('SELECT book_id FROM books').all()) { _upsertBookMeta(r.book_id); counts.book++; }
  for (const r of _q('SELECT chapter_id FROM chapters').all()) { _upsertChapter(r.chapter_id); counts.chapter++; }
  for (const r of _q('SELECT page_id FROM pages').all()) { _upsertPage(r.page_id); counts.page++; }
  for (const r of _q('SELECT id FROM figures').all()) { _upsertFigure(r.id); counts.figure++; }
  for (const r of _q('SELECT id FROM locations').all()) { _upsertLocation(r.id); counts.location++; }
  for (const r of _q('SELECT id FROM figure_scenes').all()) { _upsertScene(r.id); counts.scene++; }
  for (const r of _q('SELECT id FROM ideen').all()) { _upsertIdea(r.id); counts.idea++; }
  for (const r of _q('SELECT id FROM songs').all()) { _upsertSong(r.id); counts.song++; }
  for (const r of _q('SELECT id FROM research_items').all()) { _upsertResearch(r.id); counts.research++; }
  for (const r of _q('SELECT id FROM plot_beats').all()) { _upsertBeat(r.id); counts.beat++; }
  _setMeta('reindex_required', '0');
  _setMeta('index_version', INDEX_VERSION);
  _setMeta('last_reindex', new Date().toISOString());
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  logger.info(`[search] Reindex abgeschlossen in ${Date.now() - t0}ms: ${total} Eintraege (${JSON.stringify(counts)}).`);
  return counts;
}

function reindexIfNeeded() {
  if (_getMeta('reindex_required') === '1' || _getMeta('index_version') !== INDEX_VERSION) {
    try { reindexAll(); }
    catch (e) { logger.error(`[search] Initial-Reindex fehlgeschlagen: ${e.message}`); }
  }
}

// FTS5-Segmente zusammenfalten wie `'optimize'`, aber in Schritten von MERGE_PAGES
// Seiten: der Befehl am Stück hielte den Prozess je nach Platte über eine Sekunde
// an. Ablauf laut FTS5-Doku: einmal negativ (alles vormerken), dann positiv, bis
// ein Schritt weniger als 2 Zeilen ändert.
const MERGE_PAGES = 100;
function* _optimizeSteps(table) {
  const merge = _q(`INSERT INTO ${table}(${table}, rank) VALUES('merge', ?)`);
  const total = _q('SELECT total_changes()').pluck();
  for (let pages = -MERGE_PAGES; ; pages = MERGE_PAGES) {
    const before = total.get();
    merge.run(pages);
    if (total.get() - before < 2) return;
    yield;
  }
}

async function optimize() {
  try {
    await runStepsPaced(_optimizeSteps('search_index'));
    await runStepsPaced(_optimizeSteps('search_trigram'));
    _setMeta('last_optimize', new Date().toISOString());
  } catch (e) {
    logger.warn(`[search] optimize fehlgeschlagen: ${e.message}`);
  }
}

// Query-Parser (Phrasen, Ausschluss, Auto-Prefix, ß/ss): lib/search/match-query.js.
const { buildMatchQuery, ssVariants: _ssVariants } = require('./search/match-query');

const { escHtml: _escHtml } = require('./esm-bridge').escapeSync();
function _escSnippet(s, openSentinel, closeSentinel) {
  // HTML-escape User-Content, dann Sentinel-Marker zu `<mark>`-Tags ersetzen.
  // Reihenfolge zwingend: erst escape (sonst werden injizierte `<mark>` mit
  // escaped), dann Sentinel-Replace.
  const escaped = _escHtml(s);
  const openRe = new RegExp(openSentinel, 'g');
  const closeRe = new RegExp(closeSentinel, 'g');
  return escaped.replace(openRe, '<mark>').replace(closeRe, '</mark>');
}

// Kapitel an Abschnitts-Treffer hängen: lib/search/page-chapters.js.
const { attachChapters } = require('./search/page-chapters');

// attachNavIds (ID, unter der die Oberflaeche einen Treffer oeffnet): lib/search/nav-ids.js.
const { attachNavIds } = require('./search/nav-ids');

function query(input, opts = {}) {
  const {
    allowedBookIds = null,
    kinds = null,
    bookId = null,
    limit = 50,
    offset = 0,
    anyTerms = false,
    // E-Mail des Lesers: Arten mit Daten pro User (USER_KINDS) nur aus seinem
    // Bestand. Ohne Option ungefiltert — Server-Konsumenten, die selbst skopieren.
    user = undefined,
    // strict: Konsumenten, die einen Treffer als Beleg speichern (Motiv-Scan).
    // Ein SQL-Fehler wirft statt «keine Treffer» zu melden, und der Titel-
    // Trigram-Fallback bleibt aus — ein Teilwort im Titel ist kein Textbeleg.
    strict = false,
    // { [kind]: entityIds[] }: nur diese Eintraege, vor dem Trefferschnitt
    // (Kapitel-Filter der Suche, Ausschnitt-Suche). Arten ohne IDs fallen weg.
    restrictTo = null,
  } = opts;
  const match = buildMatchQuery(input, { anyTerms });
  if (!match) return { hits: [], fallback: false, more: false };
  // Der Motiv-Scan (strict) braucht sein buchgrössen-abhängiges Cap (bis 500)
  // auch je Trigger-Begriff; die Suchoberfläche bleibt bei 200 je Seite.
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), strict ? 500 : 200);
  const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);

  const filter = _scopeFilter({ kinds, bookId, allowedBookIds, user, restrictTo });
  if (!filter) return { hits: [], fallback: false, more: false };
  const whereParts = ['search_index MATCH ?', ...filter.where];
  const args = [match, ...filter.args];

  // Sentinel-Marker statt direkter <mark>-Tags, damit `body`-Inhalt mit
  // rohen HTML-Sonderzeichen (z.B. dekodierte Titel/Figurennamen) sicher
  // escaped werden kann, bevor das Frontend `snippet` per x-html rendert.
  const SNIP_OPEN = '';
  const SNIP_CLOSE = '';
  const sql = `
    SELECT kind, entity_id, book_id, title,
           snippet(search_index, 5, '${SNIP_OPEN}', '${SNIP_CLOSE}', '...', 12) AS snippet,
           ${_BM25} AS rank
      FROM search_index
     WHERE ${whereParts.join(' AND ')}
     ORDER BY rank
     LIMIT ? OFFSET ?
  `;
  // Eine Zeile mehr holen: zeigt, ob hinter dieser Seite weitere Treffer liegen.
  args.push(safeLimit + 1, safeOffset);
  let rows;
  try {
    rows = db.prepare(sql).all(...args);
  } catch (e) {
    logger.warn(`[search] FTS-Query fehlgeschlagen ("${input}"): ${e.message}`);
    if (strict) throw e;
    return { hits: [], fallback: false, more: false };
  }
  const more = rows.length > safeLimit;
  if (more) rows = rows.slice(0, safeLimit);
  for (const r of rows) {
    if (typeof r.snippet === 'string') r.snippet = _escSnippet(r.snippet, SNIP_OPEN, SNIP_CLOSE);
  }
  if (rows.length) { attachChapters(rows); return { hits: rows, fallback: false, more }; }

  // Single-Word-Zero-Hit-Fallback: Trigram auf Titel. Nur auf der ersten Seite:
  // eine leere Folgeseite heisst «keine weiteren Treffer», nicht «nichts gefunden».
  if (safeOffset > 0 || strict) return { hits: [], fallback: false, more: false };
  const tRows = _trigramFallback(input, filter, safeLimit);
  if (!tRows) return { hits: [], fallback: false, more: false };
  attachChapters(tRows);
  return { hits: tRows, fallback: true, more: false };
}

// Trigram-Treffer auf Titel fuer eine Ein-Wort-Anfrage ohne Volltext-Treffer.
// null = kein Fallback (mehrere Woerter, zu kurz, Fehler).
function _trigramFallback(input, filter, limit) {
  const words = (input || '').trim().split(/\s+/).filter(Boolean);
  if (words.length !== 1) return null;
  // Satzzeichen am Rand fallen weg, im Wort bleiben sie: der Trigram-Index
  // matcht Teilstrings literal («k'n'R» in «Rock'n'Roll»). Als FTS5-String
  // gequotet (`"` verdoppelt) ist kein Zeichen Syntax — auch `-` nicht. ß und ss
  // als ODER-Gruppe wie im Haupt-Index.
  const single = words[0].replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if ([...single].length < 3) return null;
  const tMatch = _ssVariants(single).map(v => '"' + v.replace(/"/g, '""') + '"').join(' OR ');

  const tWhere = ['search_trigram MATCH ?', ...filter.where];
  const tArgs = [tMatch, ...filter.args, limit];
  const tSql = `
    SELECT kind, entity_id, book_id, title,
           '' AS snippet,
           0.0 AS rank
      FROM search_trigram
     WHERE ${tWhere.join(' AND ')}
     LIMIT ?
  `;
  try { return db.prepare(tSql).all(...tArgs); }
  catch (e) {
    logger.warn(`[search] Trigram-Fallback fehlgeschlagen ("${input}"): ${e.message}`);
    return null;
  }
}

// Alle Treffer einer Anfrage ohne Snippet, nach Relevanz, hoechstens `cap` —
// Grundlage einer Sortierung ausserhalb der Relevanz (lib/search/sort.js), die
// erst ueber die ganze Treffermenge ordnet und dann eine Seite schneidet.
// `truncated`: es gab mehr als `cap` Treffer, sortiert werden die relevantesten.
function matchAll(input, opts = {}) {
  const { kinds = null, bookId = null, allowedBookIds = null, user = undefined, restrictTo = null, cap = 2000 } = opts;
  const empty = { rows: [], fallback: false, truncated: false };
  const match = buildMatchQuery(input);
  if (!match) return empty;
  const filter = _scopeFilter({ kinds, bookId, allowedBookIds, user, restrictTo });
  if (!filter) return empty;
  const sql = `
    SELECT kind, entity_id, book_id, title, ${_BM25} AS rank
      FROM search_index
     WHERE ${['search_index MATCH ?', ...filter.where].join(' AND ')}
     ORDER BY rank
     LIMIT ?
  `;
  let rows;
  try { rows = db.prepare(sql).all(match, ...filter.args, cap + 1); }
  catch (e) {
    logger.warn(`[search] FTS-Query (alle) fehlgeschlagen ("${input}"): ${e.message}`);
    return empty;
  }
  const truncated = rows.length > cap;
  if (truncated) rows = rows.slice(0, cap);
  if (rows.length) return { rows, fallback: false, truncated };
  const tRows = _trigramFallback(input, filter, cap);
  return tRows ? { rows: tRows, fallback: true, truncated: false } : empty;
}

// Snippet + Kapitelname fuer eine schon geschnittene Trefferseite aus matchAll.
// Mutiert in-place; Zeilen ohne Body-Treffer (Trigram) behalten ein leeres Snippet.
function finishHits(input, rows) {
  for (const r of rows) r.snippet = r.snippet || '';
  const match = buildMatchQuery(input);
  const byRowid = new Map();
  for (const r of rows) {
    try { byRowid.set(_rowid(r.kind, r.entity_id), r); } catch { /* ungueltige ID: ohne Snippet */ }
  }
  if (match && byRowid.size) {
    const SNIP_OPEN = '\u0001';
    const SNIP_CLOSE = '\u0002';
    const ids = [...byRowid.keys()];
    try {
      const snips = db.prepare(`
        SELECT rowid AS rid, snippet(search_index, 5, '${SNIP_OPEN}', '${SNIP_CLOSE}', '...', 12) AS snippet
          FROM search_index
         WHERE search_index MATCH ? AND rowid IN (${qMarks(ids)})
      `).all(match, ...ids);
      for (const sn of snips) {
        const r = byRowid.get(sn.rid);
        if (r && typeof sn.snippet === 'string') r.snippet = _escSnippet(sn.snippet, SNIP_OPEN, SNIP_CLOSE);
      }
    } catch (e) {
      logger.warn(`[search] Snippets fehlgeschlagen ("${input}"): ${e.message}`);
    }
  }
  attachChapters(rows);
  return rows;
}

// WHERE-Teile fuer Art, Buch und User — gleich fuer Haupt-Index und Trigram
// (beide fuehren dieselben UNINDEXED-Spalten). null = garantiert leer.
function _scopeFilter({ kinds, bookId, allowedBookIds, user, restrictTo = null }) {
  const where = [];
  const args = [];
  let effKinds = null;
  if (Array.isArray(kinds) && kinds.length) {
    effKinds = kinds.filter(k => VALID_KINDS.has(k));
    if (!effKinds.length) return null;
    where.push(`kind IN (${qMarks(effKinds)})`);
    args.push(...effKinds);
  }
  if (bookId) {
    where.push('book_id = ?');
    args.push(bookId);
  } else if (Array.isArray(allowedBookIds)) {
    if (!allowedBookIds.length) return null;
    where.push(`book_id IN (${qMarks(allowedBookIds)})`);
    args.push(...allowedBookIds);
  }
  if (restrictTo) {
    const scoped = Object.entries(restrictTo)
      .filter(([k, ids]) => ids?.length && VALID_KINDS.has(k) && (!effKinds || effKinds.includes(k)));
    if (!scoped.length) return null;
    where.push(`(${scoped.map(() => '(kind = ? AND entity_id IN (SELECT value FROM json_each(?)))').join(' OR ')})`);
    for (const [k, ids] of scoped) args.push(k, JSON.stringify(ids.map(Number)));
  }
  if (user !== undefined) {
    const userKinds = [...USER_KINDS].filter(k => !effKinds || effKinds.includes(k));
    if (userKinds.length) {
      where.push(`(kind NOT IN (${qMarks(userKinds)}) OR user_email IS ?)`);
      args.push(...userKinds, user ?? null);
    }
  }
  return { where, args };
}

// Anzahl indizierter Entitäten eines Buches (optional auf kinds gefiltert). Billiger
// COUNT über den abgeleiteten FTS-Index — dient dem Motiv-Scan zum buchgrössen-
// abhängigen Skalieren seines Fundstellen-Caps (TOP_K), ohne Buchinhalt zu laden.
function countEntities(bookId, kinds = null) {
  if (!bookId) return 0;
  const parts = ['book_id = ?'];
  const args = [bookId];
  if (Array.isArray(kinds) && kinds.length) {
    const filtered = kinds.filter(k => VALID_KINDS.has(k));
    if (!filtered.length) return 0;
    parts.push(`kind IN (${qMarks(filtered)})`);
    args.push(...filtered);
  }
  try {
    return db.prepare(`SELECT COUNT(*) AS n FROM search_index WHERE ${parts.join(' AND ')}`).get(...args)?.n || 0;
  } catch (e) {
    logger.warn(`[search] countEntities fehlgeschlagen (book=${bookId}): ${e.message}`);
    return 0;
  }
}

module.exports = {
  upsertPage:     _safe(_upsertPage,     'upsertPage'),
  upsertChapter:  _safe(_upsertChapter,  'upsertChapter'),
  upsertBookMeta: _safe(_upsertBookMeta, 'upsertBookMeta'),
  upsertFigure:   _safe(_upsertFigure,   'upsertFigure'),
  upsertLocation: _safe(_upsertLocation, 'upsertLocation'),
  upsertScene:    _safe(_upsertScene,    'upsertScene'),
  upsertIdea:     _safe(_upsertIdea,     'upsertIdea'),
  upsertSong:     _safe(_upsertSong,     'upsertSong'),
  upsertResearch: _safe(_upsertResearch, 'upsertResearch'),
  upsertBeat:     _safe(_upsertBeat,     'upsertBeat'),
  rebuildKindForBook: _safe(_rebuildKindForBook, 'rebuildKindForBook'),
  remove: _safe(remove, 'remove'),
  removeAllForBook: _safe(_removeAllForBook, 'removeAllForBook'),
  removeKindForBook: _safe(_removeKindForBook, 'removeKindForBook'),
  pruneOrphans: _safe(_pruneOrphans, 'pruneOrphans'),
  refreshKindsForBook,
  reindexAll,
  reindexIfNeeded,
  optimize,
  query,
  matchAll,
  finishHits,
  attachNavIds,
  countEntities,
  htmlToText,
  htmlToIndexText,
  buildMatchQuery,
  VALID_KINDS,
  USER_KINDS,
};
