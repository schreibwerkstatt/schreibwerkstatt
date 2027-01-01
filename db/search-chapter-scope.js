'use strict';
// Kapitel-Filter der Suche (Volltext + sinngemäss): welche Einträge eines Buchs
// gehören zu den gewählten Kapiteln? Ergebnis ist die Form `restrictTo`
// ({ [kind]: entityIds[] }), die lib/search.js und lib/semantic-retrieval.js vor dem
// Trefferschnitt anwenden. Ein Kapitel meint seinen ganzen Teilbaum
// (docs/chapter-hierarchy.md). Arten ohne Kapitelbezug (Buch) bekommen keine IDs und
// fallen damit aus der gefilterten Suche.
//
// Zuordnung wie in den Katalog-Karten: Figuren, Schauplätze und Songs über ihre
// Kapitel-Auftritte, Szenen/Ideen über Kapitel oder Abschnitt, Beats erben das Kapitel
// ihres Strangs, Fundstücke über ihre Verknüpfungen, Buchfakten über ihre Belegstellen.
// User-Skopierung macht die Suche selbst.

const { db } = require('./connection');
const { inClause } = require('../lib/validate');
const { getDescendantChapterIds } = require('./book-order');

// SELECT je Art: `c`/`p` sind fertige IN-Listen (Kapitel bzw. ihre Abschnitte), `args`
// nennt die Reihenfolge der Parameter.
const KIND_SQL = {
  scene: { args: ['book', 'c', 'p'], sql: (c, p) => `
    SELECT id FROM figure_scenes WHERE book_id = ? AND (chapter_id IN ${c} OR page_id IN ${p})` },
  figure: { args: ['book', 'c'], sql: (c) => `
    SELECT DISTINCT f.id FROM figures f JOIN figure_appearances fa ON fa.figure_id = f.id
     WHERE f.book_id = ? AND fa.chapter_id IN ${c}` },
  location: { args: ['book', 'c'], sql: (c) => `
    SELECT DISTINCT l.id FROM locations l JOIN location_chapters lc ON lc.location_id = l.id
     WHERE l.book_id = ? AND lc.chapter_id IN ${c}` },
  song: { args: ['book', 'c'], sql: (c) => `
    SELECT DISTINCT s.id FROM songs s JOIN song_chapters sc ON sc.song_id = s.id
     WHERE s.book_id = ? AND sc.chapter_id IN ${c}` },
  idea: { args: ['book', 'c', 'p'], sql: (c, p) => `
    SELECT id FROM ideen WHERE book_id = ? AND (chapter_id IN ${c} OR page_id IN ${p})` },
  beat: { args: ['book', 'c'], sql: (c) => `
    SELECT b.id FROM plot_beats b LEFT JOIN plot_threads bt ON bt.id = b.thread_id
     WHERE b.book_id = ? AND COALESCE(b.chapter_id, bt.chapter_id) IN ${c}` },
  fact: { args: ['book', 'c', 'p'], sql: (c, p) => `
    SELECT id FROM world_facts WHERE book_id = ?
       AND (id IN (SELECT fact_id FROM world_fact_chapters WHERE chapter_id IN ${c})
         OR id IN (SELECT fact_id FROM world_fact_pages WHERE page_id IN ${p}))` },
};

/** `{ [kind]: ids[] }` der Einträge in den Kapiteln `chapterIds` (samt Unterkapiteln).
 *  Kapitel eines anderen Buchs zählen nicht; bleibt keines übrig, sind alle Listen leer. */
function entityIdsInChapters(bookId, chapterIds, kinds) {
  const sel = inClause(chapterIds);
  const own = db.prepare(`SELECT chapter_id FROM chapters WHERE book_id = ? AND chapter_id IN ${sel.sql}`)
    .all(bookId, ...sel.values).map(r => r.chapter_id);
  const chapters = [...new Set(own.flatMap(id => getDescendantChapterIds(id, { includeSelf: true })))];
  const c = inClause(chapters);
  const pages = db.prepare(`SELECT page_id FROM pages WHERE book_id = ? AND chapter_id IN ${c.sql}`)
    .all(bookId, ...c.values).map(r => r.page_id);
  const p = inClause(pages);
  const params = { book: [bookId], c: c.values, p: p.values };

  const out = {};
  for (const kind of kinds) {
    if (kind === 'chapter') out[kind] = chapters;
    else if (kind === 'page' || kind === 'summary') out[kind] = pages;
    else if (kind === 'research') {
      // Stellen-Regel der Fundstücke liegt beim Recherche-Board.
      const { itemIdsAtPlace } = require('./research-items');
      out[kind] = [...new Set(own.flatMap(id => itemIdsAtPlace(bookId, { chapterId: id })))];
    } else {
      const k = KIND_SQL[kind];
      out[kind] = k
        ? db.prepare(k.sql(c.sql, p.sql)).all(...k.args.flatMap(a => params[a])).map(r => r.id)
        : [];
    }
  }
  return out;
}

module.exports = { entityIdsInChapters };
