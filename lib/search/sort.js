'use strict';
// Treffer-Sortierung der Volltextsuche ausserhalb der Relevanz.
//
// Relevanz sortiert FTS5 selbst (bm25) und blaettert per LIMIT/OFFSET. Jede
// andere Ordnung braucht die ganze Treffermenge: matchAll holt sie ohne Snippet
// (gedeckelt, die relevantesten zuerst), hier wird geordnet, dann die Seite
// geschnitten und nur fuer sie das Snippet gebaut (finishHits).
//
//   title_asc / title_desc  Titel, sprachbewusst (wie compareText im Frontend);
//                           Treffer ohne Titel stehen in beiden Richtungen am Ende
//   created / updated       neueste zuerst; Arten ohne Anlagezeit (Analyse-Daten)
//                           zaehlen mit ihrer letzten Aenderung, ohne Zeit am Ende
//   book_order              Lesereihenfolge (book_order-Tree via bookOutline):
//                           je Buch erst der Buch-Treffer, dann Kapitel und
//                           Abschnitte wie im Inhaltsverzeichnis, dann die
//                           uebrigen Arten nach Art und Titel. Mehrere Buecher
//                           stehen nach Buchname.
// Gleichstand entscheidet die Relevanz.
//
// `closedLast` (unabhaengig von der Sortierung, auch zu 'relevance'): Treffer
// mit abgeschlossenem Arbeitsstand (CLOSED_STATUS, z.B. erledigte Ideen) stehen
// hinter allen uebrigen, untereinander in der gewaehlten Ordnung. Geordnet wird
// vor dem Seitenschnitt, damit ein offener Treffer nicht hinter abgeschlossenen
// aus der Seite faellt (Command-Palette: 8 Plaetze).

const searchIndex = require('../search');
const { entityDates, bookNames, entityStatus } = require('../../db/search-sort');
const logger = require('../../logger');

const SORTS = ['relevance', 'title_asc', 'title_desc', 'created', 'updated', 'book_order'];
const SORT_CAP = 2000;
// Reihenfolge der Arten ohne Platz im Inhaltsverzeichnis (Buchreihenfolge).
const KIND_ORDER = ['book', 'chapter', 'page', 'scene', 'figure', 'location', 'beat', 'idea', 'research', 'song'];
const LOCALES = new Set(['de', 'en']);
// Abgeschlossene Stufen je Art (Ideen: docs/ideen-board.md, Recherche:
// docs/recherche-board.md, Beats: docs/plot.md). Archivierte Fundstuecke zaehlen
// unabhaengig von der Stufe als abgeschlossen.
const CLOSED_STATUS = {
  idea: new Set(['erledigt', 'verworfen']),
  research: new Set(['eingearbeitet', 'verworfen']),
  beat: new Set(['im_buch', 'verworfen']),
};
const _isClosed = (kind, st) => !!st && (st.archived || !!CLOSED_STATUS[kind]?.has(st.status));

// Haengt `status` (und `archived: true`) an Treffer mit Stufe (Ideen,
// Recherche, Beats); andere Arten bleiben ohne. Mutiert in-place.
function attachStatus(rows) {
  const st = entityStatus(rows);
  for (const r of rows) {
    const s = st.get(`${r.kind}:${r.entity_id}`);
    if (!s) continue;
    r.status = s.status;
    if (s.archived) r.archived = true;
  }
  return rows;
}

function parseSort(raw) {
  const s = String(raw || '').trim();
  return SORTS.includes(s) ? s : 'relevance';
}

const _collators = new Map();
function _collator(locale) {
  const tag = LOCALES.has(locale) ? locale : 'de';
  let c = _collators.get(tag);
  if (!c) { c = new Intl.Collator(tag, { numeric: true, sensitivity: 'base' }); _collators.set(tag, c); }
  return c;
}

const _key = (r) => `${r.kind}:${r.entity_id}`;
const _byRank = (a, b) => (a.rank - b.rank) || (a.entity_id - b.entity_id);

function _titleCompare(coll, dir) {
  return (a, b) => {
    const ta = String(a.title || '').trim();
    const tb = String(b.title || '').trim();
    if (!ta !== !tb) return ta ? -1 : 1; // ohne Titel ans Ende, unabhaengig von der Richtung
    return (dir * coll.compare(ta, tb)) || _byRank(a, b);
  };
}

function _dateCompare(dates, field) {
  return (a, b) => {
    const da = dates.get(_key(a))?.[field] ?? null;
    const dbv = dates.get(_key(b))?.[field] ?? null;
    if (da == null || dbv == null) {
      if (da == null && dbv == null) return _byRank(a, b);
      return da == null ? 1 : -1;
    }
    return (dbv - da) || _byRank(a, b);
  };
}

// Map `${kind}:${id}` → Index in der Lesereihenfolge seines Buchs.
async function _outlineIndex(rows) {
  const contentStore = require('../content-store'); // lazy: content-store requiret lib/search
  const books = [...new Set(rows.filter(r => r.kind === 'page' || r.kind === 'chapter').map(r => r.book_id))];
  const idx = new Map();
  for (const bookId of books) {
    try {
      const outline = await contentStore.bookOutline(bookId, {});
      outline.forEach((n, i) => idx.set(`${n.type}:${n.id}`, i));
    } catch (e) {
      logger.warn(`[search] Gliederung fuer Buchreihenfolge fehlgeschlagen (book=${bookId}): ${e.message}`);
    }
  }
  return idx;
}

async function _bookOrderCompare(rows, coll) {
  const idx = await _outlineIndex(rows);
  const names = bookNames(rows.map(r => r.book_id));
  const kindRank = (k) => { const i = KIND_ORDER.indexOf(k); return i < 0 ? KIND_ORDER.length : i; };
  // Stufe im Buch: 0 Buch-Treffer, 1 Gliederung, 2 uebrige Arten.
  const tier = (r) => (r.kind === 'book' ? 0 : idx.has(_key(r)) ? 1 : 2);
  const titleCmp = _titleCompare(coll, 1);
  return (a, b) => {
    if (a.book_id !== b.book_id) {
      return coll.compare(names.get(a.book_id) || '', names.get(b.book_id) || '') || (a.book_id - b.book_id);
    }
    const ta = tier(a), tb = tier(b);
    if (ta !== tb) return ta - tb;
    if (ta === 1) return idx.get(_key(a)) - idx.get(_key(b));
    return (kindRank(a.kind) - kindRank(b.kind)) || titleCmp(a, b);
  };
}

/**
 * Sortierte Trefferseite. Optionen wie lib/search.js#query, dazu `sort`
 * (siehe SORTS), `locale` (de|en, Titelvergleich) und `closedLast`.
 * @returns {Promise<{hits: object[], fallback: boolean, more: boolean, truncated: boolean}>}
 */
async function querySorted(input, opts = {}) {
  const { sort, locale = 'de', limit = 50, offset = 0, closedLast = false, ...scope } = opts;
  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);
  const { rows, fallback, truncated } = searchIndex.matchAll(input, { ...scope, cap: SORT_CAP });
  if (!rows.length) return { hits: [], fallback: false, more: false, truncated: false };

  const coll = _collator(locale);
  let cmp;
  if (sort === 'title_asc') cmp = _titleCompare(coll, 1);
  else if (sort === 'title_desc') cmp = _titleCompare(coll, -1);
  else if (sort === 'created' || sort === 'updated') cmp = _dateCompare(entityDates(rows), sort);
  else if (sort === 'book_order') cmp = await _bookOrderCompare(rows, coll);
  else cmp = _byRank;
  if (closedLast) {
    const st = entityStatus(rows);
    const closed = (r) => (_isClosed(r.kind, st.get(_key(r))) ? 1 : 0);
    const inner = cmp;
    cmp = (a, b) => (closed(a) - closed(b)) || inner(a, b);
  }
  rows.sort(cmp);

  const page = rows.slice(safeOffset, safeOffset + safeLimit);
  searchIndex.finishHits(input, page);
  return { hits: page, fallback, more: rows.length > safeOffset + safeLimit, truncated };
}

module.exports = { SORTS, SORT_CAP, CLOSED_STATUS, parseSort, querySorted, attachStatus };
