'use strict';
// Welche Kapitel sind von der Ausgabe ausgeschlossen? Ein Kapitel mit
// `excluded`-Flag nimmt seinen ganzen Teilbaum mit: ist ein Elternkapitel
// ausgeschlossen, fallen auch dessen Unterkapitel heraus.
//
// Ein Ort fuer die Regel — gelesen von den Export-/Share-Scopes
// (lib/load-contents.js) und vom Fund-Index des Buchs
// (db/sources/citations.js#listBookCitations: Nummern und Verzeichnis des
// Buch-Exports zaehlen nur, was der Export rendert). Pure, ohne DB.

/** Set der ausgeschlossenen Kapitel-Ids (inkl. Nachfahren).
 *  @param {Array<{id:number, parent_chapter_id:?number, excluded:any}>} chapters */
function excludedChapterIds(chapters) {
  const byId = new Map(chapters.map(c => [c.id, c]));
  const isExcluded = (c) => {
    let cur = c;
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      if (cur.excluded) return true;
      seen.add(cur.id);
      cur = cur.parent_chapter_id != null ? byId.get(cur.parent_chapter_id) : null;
    }
    return false;
  };
  const set = new Set();
  for (const c of chapters) if (isExcluded(c)) set.add(c.id);
  return set;
}

module.exports = { excludedChapterIds };
