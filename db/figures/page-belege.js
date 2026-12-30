'use strict';
// Abschnitte, in denen eine Figur ohne Eigennamen auftritt (figure_page_belege,
// docs/komplett.md «Namenlose Figuren»). Die Namenssuche findet sie dort nicht.
//   quelle 'analyse'  — von der Komplettanalyse genannt; zählt als Beleg.
//   quelle 'semantik' — Vorschlag der Bedeutungssuche (routes/jobs/figure-locate.js);
//                       nur Anzeige, nie Grundlage weiterer Ableitungen.

const { db } = require('../connection');
require('../migrations');
const { chapterIdByName, pageIdInChapter, pageIdAnywhere, normPageRef, toRefString } = require('../write-helpers');

const MAX_ABSCHNITTE = 60;

/** [{ kapitel, seite }] der Analyse → page_ids. Unauflösbares fällt weg: ein geratener
 *  Abschnitt wäre still falsch. Ohne Abschnittstitel nur, wenn das Kapitel genau einen hat. */
function resolveAbschnitte(abschnitte, idMaps) {
  const out = new Set();
  const pages = idMaps?.pageNameToIdByChapter;
  if (!Array.isArray(abschnitte) || !pages) return [];
  for (const a of abschnitte.slice(0, MAX_ABSCHNITTE)) {
    const seite = toRefString(typeof a === 'object' && a ? a.seite : a);
    const chapterId = chapterIdByName(idMaps.chNameToId, a?.kapitel);
    let id = null;
    if (seite) id = chapterId != null ? pageIdInChapter(pages, chapterId, seite) : pageIdAnywhere(pages, seite);
    if (id == null && chapterId != null && (!seite || normPageRef(seite) === normPageRef(toRefString(a?.kapitel)))) {
      const own = Object.values(pages[chapterId] || {});
      if (own.length === 1) id = own[0];
    }
    if (id != null) out.add(id);
  }
  return [...out];
}

// Belege aus Kapiteln, die der Lauf nicht auswerten konnte (`keep`, JSON-Array), bleiben stehen.
const _del = db.prepare(`DELETE FROM figure_page_belege WHERE figure_id = @figure AND NOT (quelle = 'analyse'
  AND page_id IN (SELECT page_id FROM pages WHERE chapter_id IN (SELECT value FROM json_each(@keep))))`);
const _delAnalyse = db.prepare("DELETE FROM figure_page_belege WHERE figure_id = ? AND quelle = 'analyse'");
const _ins = db.prepare(`INSERT OR IGNORE INTO figure_page_belege (figure_id, page_id, quelle)
  SELECT f.id, p.page_id, @quelle FROM figures f JOIN pages p ON p.book_id = f.book_id
   WHERE f.id = @figure AND p.page_id = @page`);

/** Belege eines Analyse-Laufs schreiben. Eine leere Liste löscht nichts («diesmal nicht
 *  genannt» ist kein Gegenbeweis), ausser die Figur hat jetzt einen Namen.
 *  `keepChapterIds`: Kapitel, die in diesem Lauf ausfielen. */
function saveAnalysedAbschnitte(figureId, f, idMaps, { keepChapterIds = null } = {}) {
  const pageIds = resolveAbschnitte(f?.abschnitte, idMaps);
  if (pageIds.length) {
    _del.run({ figure: figureId, keep: JSON.stringify([...(keepChapterIds || [])]) });
    for (const page of pageIds) _ins.run({ figure: figureId, page, quelle: 'analyse' });
  } else if (f?.namenlos === false) _delAnalyse.run(figureId);
  return pageIds.length;
}

/** Die Figur hat jetzt einen Namen: ihre Nennungen findet die Namenssuche. */
const dropAnalysedBelege = (figureId) => { _delAnalyse.run(figureId); };

/** Aktive Figuren aller Konten eines Buchs, die weder beim Namen genannt noch durch Szene,
 *  Ereignis oder Analyse belegt sind, mit den Kapiteln, die die Analyse nennt. */
function listUnlocatedFigures(bookId) {
  const { occurrencesSql } = require('../catalog-mentions');
  return db.prepare(`
    SELECT f.id, f.name, f.namenlos, json_group_array(fa.chapter_id) AS kapitel
      FROM figures f JOIN figure_appearances fa ON fa.figure_id = f.id
     WHERE f.book_id = @book AND COALESCE(f.stale, 0) = 0
       AND f.id NOT IN (SELECT o.eid FROM (${occurrencesSql('figure')}) o)
     GROUP BY f.id ORDER BY f.id`).all({ book: bookId })
    .map(r => ({ ...r, kapitel: JSON.parse(r.kapitel) }));
}

/** Vermutungen eines Buchs ersetzen: [{ figure_id, page_id }]. Belege der Analyse bleiben. */
const replaceSemanticBelege = db.transaction((bookId, treffer) => {
  db.prepare(`DELETE FROM figure_page_belege WHERE quelle = 'semantik'
    AND figure_id IN (SELECT id FROM figures WHERE book_id = ?)`).run(bookId);
  for (const t of treffer) _ins.run({ figure: t.figure_id, page: t.page_id, quelle: 'semantik' });
});

const _vermutet = db.prepare(`SELECT f.fig_id AS id, b.page_id
  FROM figure_page_belege b JOIN figures f ON f.id = b.figure_id
 WHERE b.quelle = 'semantik' AND f.book_id = ? AND f.user_email IS ? ORDER BY b.page_id`);
const listSemanticBelege = (bookId, userEmail) => _vermutet.all(bookId, userEmail || null);

module.exports = { resolveAbschnitte, saveAnalysedAbschnitte, dropAnalysedBelege, listUnlocatedFigures, replaceSemanticBelege, listSemanticBelege };
