'use strict';
// Wechselt ein Abschnitt das Kapitel, folgen die Kapitelbezüge der Analyse: Szenen,
// Ereignisse, Altersbelege, Welt-Fakten und Zeitstrahl, für alle User des Buchs.
//
// Why: der Kapitelbezug steht neben dem Abschnitt noch einmal in der Zeile. Am Text ändert
// ein Verschieben nichts, also liest auch der Delta-Lauf den Abschnitt nicht neu; ohne das
// Nachführen stünde die Szene bis zum nächsten vollen Lauf im alten Kapitel.
//
// Einziger Aufrufer ist book-order.js#materializeTree, in dessen Transaktion.
const { db } = require('./connection');
require('./migrations');
const { touchAppearances } = require('./komplett-delta-katalog');
const { factChapterIds, setFactChapters } = require('./world-fact-write');
const { keepTimelineState } = require('./komplett-zeitstrahl-stand');

const _IN = 'IN (SELECT value FROM json_each(?))';
const _groupBy = (rows, key) => {
  const out = new Map();
  for (const r of rows) { if (!out.has(r[key])) out.set(r[key], []); out.get(r[key]).push(r); }
  return out;
};

/** Neue Kapitel eines Eintrags mit mehreren Belegen. Ein altes Kapitel, das der Eintrag gar
 *  nicht (mehr) nennt, zieht kein neues nach: der Autor hat es entfernt.
 *  @param {Array} belege  alle Belege heute: { page_id, chapter_id }
 *  @returns {{ dazu: number[], weg: Array<number|null> }} */
function _folge(da, belege, altVon, { ohneKapitel = true } = {}) {
  const heute = new Set(belege.map(b => b.chapter_id)), dazu = new Set(), weg = new Set();
  for (const b of belege) {
    if (!altVon.has(b.page_id)) continue;
    const alt = altVon.get(b.page_id);
    if (alt == null ? !ohneKapitel : !da.has(alt)) continue;
    if (b.chapter_id != null && !da.has(b.chapter_id)) dazu.add(b.chapter_id);
    if (!heute.has(alt)) weg.add(alt);
  }
  return { dazu: [...dazu], weg: [...weg] };
}

function _followFacts(bookId, ids, altVon) {
  const rows = db.prepare(`SELECT fp.fact_id, fp.page_id, p.chapter_id, f.manually_edited FROM world_fact_pages fp
      JOIN pages p ON p.page_id = fp.page_id JOIN world_facts f ON f.id = fp.fact_id
     WHERE f.book_id = ? AND fp.fact_id IN (SELECT fact_id FROM world_fact_pages WHERE page_id ${_IN})`).all(bookId, ids);
  for (const [factId, belege] of _groupBy(rows, 'fact_id')) {
    setFactChapters(factId, _folge(new Set(factChapterIds(factId)), belege, altVon, { ohneKapitel: !belege[0].manually_edited }));
  }
}

function _followTimeline(bookId, ids, altVon) {
  const rows = db.prepare(`SELECT zp.event_id, zp.page_id, p.chapter_id FROM zeitstrahl_event_pages zp
      JOIN pages p ON p.page_id = zp.page_id JOIN zeitstrahl_events z ON z.id = zp.event_id
     WHERE z.book_id = ? AND zp.event_id IN (SELECT event_id FROM zeitstrahl_event_pages WHERE page_id ${_IN})`).all(bookId, ids);
  const chapters = db.prepare('SELECT chapter_id, sort_order FROM zeitstrahl_event_chapters WHERE event_id = ? ORDER BY sort_order, id');
  const ins = db.prepare('INSERT INTO zeitstrahl_event_chapters (event_id, chapter_id, sort_order) VALUES (?, ?, ?)');
  const del = db.prepare('DELETE FROM zeitstrahl_event_chapters WHERE event_id = ? AND chapter_id IS ?');
  for (const [eventId, belege] of _groupBy(rows, 'event_id')) {
    const da = chapters.all(eventId);
    const { dazu, weg } = _folge(new Set(da.map(c => c.chapter_id)), belege, altVon);
    // Das neue Kapitel erbt den Platz des alten.
    const platz = da.find(c => weg.includes(c.chapter_id))?.sort_order ?? da.length;
    for (const c of weg) del.run(eventId, c);
    for (const c of dazu) ins.run(eventId, c, platz);
  }
}

/** @param {number} bookId
 *  @param {Map<number, number|null>} altVon  verschobener Abschnitt → sein bisheriges
 *    Kapitel. `pages.chapter_id` trägt schon das neue. */
function followMovedPages(bookId, altVon) {
  if (!altVon.size) return;
  const ids = JSON.stringify([...altVon.keys()]);
  const szenen = db.prepare(`SELECT id, user_email FROM figure_scenes WHERE book_id = ? AND page_id ${_IN}`).all(bookId, ids);
  const ereignisse = db.prepare(`SELECT e.figure_id, f.user_email FROM figure_events e JOIN figures f ON f.id = e.figure_id
     WHERE f.book_id = ? AND e.page_id ${_IN}`).all(bookId, ids);
  const heutigesKapitel = (table) => db.prepare(`UPDATE ${table} SET chapter_id = (SELECT p.chapter_id FROM pages p WHERE p.page_id = ${table}.page_id)
     WHERE page_id ${_IN}`).run(ids);

  if (szenen.length) heutigesKapitel('figure_scenes');
  heutigesKapitel('figure_age_belege');
  if (ereignisse.length) {
    keepTimelineState(bookId, [...new Set(ereignisse.map(e => e.user_email))], () => heutigesKapitel('figure_events'));
  }
  for (const email of new Set([...szenen, ...ereignisse].map(r => r.user_email))) {
    touchAppearances(bookId, email, {
      szenen: new Set(szenen.filter(s => s.user_email === email).map(s => s.id)),
      figuren: new Set(ereignisse.filter(e => e.user_email === email).map(e => e.figure_id)),
    });
  }
  _followFacts(bookId, ids, altVon);
  _followTimeline(bookId, ids, altVon);
}

module.exports = { followMovedPages };
