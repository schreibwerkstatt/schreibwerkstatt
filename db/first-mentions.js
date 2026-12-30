'use strict';
// «Erste Erwähnung» von Figuren, Schauplätzen und Songs als Verweis auf einen Abschnitt
// (erste_erwaehnung_page_id). Die Analyse nennt oft nur ein Kapitel; dann gilt der frühste
// Abschnitt dieses Kapitels (samt Unterkapiteln), in dem der Eintrag vorkommt
// (db/catalog-mentions.js#occurrencesSql). Reine Ableitung ohne KI: nach jedem Lauf, nach
// dem Neuaufbau der Erwähnungen und im nächtlichen Sync.
//
// Why im genannten Kapitel und nicht buchweit: der Name allein trifft auch anderes. Die
// Figur «Schweizer vom Bodensee» stünde sonst beim ersten «Schweizer» des Buchs.

const { db } = require('./connection');
require('./migrations');
const { chapterNameMap, firstMentionTarget } = require('./write-helpers');
const { listChaptersForBook, listPageNamesForBook } = require('./content-names');
const { globalPageOrderSql } = require('./book-order');
const { occurrencesSql } = require('./catalog-mentions');
const { yieldToLoop } = require('../lib/yield-loop');

const _spec = (kind, table, chapters, col) => ({
  kind,
  entities: db.prepare(`SELECT id, erste_erwaehnung AS name, erste_erwaehnung_page_id AS page_id
     FROM ${table} WHERE book_id = ? AND TRIM(COALESCE(erste_erwaehnung, '')) <> ''`),
  chapters: db.prepare(`SELECT c.${col} AS eid, c.chapter_id FROM ${chapters} c
     JOIN ${table} e ON e.id = c.${col} WHERE e.book_id = ? AND c.chapter_id IS NOT NULL`),
  // Je Eintrag und Kapitel der frühste Abschnitt.
  occurrences: db.prepare(`
    WITH ord AS (SELECT p.page_id, p.chapter_id, ROW_NUMBER() OVER (ORDER BY ${globalPageOrderSql('p', 'c')}) AS pos
      FROM pages p LEFT JOIN chapters c ON c.chapter_id = p.chapter_id WHERE p.book_id = @book)
    SELECT o.eid, ord.chapter_id, ord.page_id, MIN(ord.pos) AS pos
      FROM (${occurrencesSql(kind)}) o JOIN ord ON ord.page_id = o.page_id
     GROUP BY o.eid, ord.chapter_id`),
  update: db.prepare(`UPDATE ${table} SET erste_erwaehnung_page_id = ? WHERE id = ?`),
});
const SPECS = [
  _spec('figure', 'figures', 'figure_appearances', 'figure_id'),
  _spec('location', 'locations', 'location_chapters', 'location_id'),
  _spec('song', 'songs', 'song_chapters', 'song_id'),
];

const _groupByEntity = (rows) => {
  const out = new Map();
  for (const r of rows) { if (!out.has(r.eid)) out.set(r.eid, []); out.get(r.eid).push(r); }
  return out;
};

// chapter_id → Set(sich selbst und alle Unterkapitel)
function chapterSubtrees(chapters) {
  const parent = new Map(chapters.map(c => [c.chapter_id, c.parent_chapter_id]));
  const out = new Map(chapters.map(c => [c.chapter_id, new Set()]));
  for (const { chapter_id: id } of chapters) {
    const seen = new Set();
    for (let c = id; c != null && !seen.has(c); c = parent.get(c)) { seen.add(c); out.get(c)?.add(id); }
  }
  return out;
}

const _linkKind = db.transaction((spec, bookId) => {
  const entities = spec.entities.all(bookId);
  if (!entities.length) return 0;
  const chapters = listChaptersForBook(bookId);
  const chNameToId = chapterNameMap(chapters);
  const pagesByChapter = {};
  for (const p of listPageNamesForBook(bookId)) (pagesByChapter[p.chapter_id ?? 0] ??= {})[p.page_name] = p.page_id;
  const subtrees = chapterSubtrees(chapters);
  const chaptersOf = _groupByEntity(spec.chapters.all(bookId));
  const occurrencesOf = _groupByEntity(spec.occurrences.all({ book: bookId }));
  const earliest = (eid, within) => (occurrencesOf.get(eid) || [])
    .filter(o => !within || within.has(o.chapter_id))
    .reduce((min, o) => (!min || o.pos < min.pos ? o : min), null)?.page_id ?? null;

  let changed = 0;
  for (const e of entities) {
    const target = firstMentionTarget(e.name, (chaptersOf.get(e.id) || []).map(c => c.chapter_id), chNameToId, pagesByChapter);
    // Passt der Name zu nichts mehr (umbenannt), bleibt ein gesetzter Verweis stehen.
    const pageId = target.pageId ?? (target.chapterId != null
      ? earliest(e.id, subtrees.get(target.chapterId))
      : e.page_id ?? earliest(e.id));
    if (pageId === e.page_id) continue;
    spec.update.run(pageId, e.id);
    changed++;
  }
  return changed;
});

/** Verweise eines Buchs für alle Konten nachführen → Zahl der Änderungen je Art. */
async function linkFirstMentions(bookId) {
  const out = {};
  for (const spec of SPECS) {
    await yieldToLoop();
    out[spec.kind] = _linkKind(spec, bookId);
  }
  return out;
}

module.exports = { linkFirstMentions, chapterSubtrees };
