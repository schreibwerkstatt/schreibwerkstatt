'use strict';
// Szenen und Ereignisse, die nur ihr Kapitel kennen, bekommen ihren Abschnitt nachgetragen,
// wo er feststeht: das Kapitel hat genau einen, und keiner wurde daraus gelöscht (dann
// könnte der Eintrag zu diesem gehören). Der Delta-Lauf liest je Abschnitt; ohne ihn sähe er
// sie nicht und legte sie ein zweites Mal an (docs/komplett.md «Einträge ohne Abschnitt»).
// Von Hand gepflegte Ereignisse bleiben, wie der Autor sie gesetzt hat.
const EINZIGER = `
  SELECT p.chapter_id, MIN(p.page_id) AS page_id FROM pages p
   WHERE p.chapter_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM page_deletions d WHERE d.chapter_id = p.chapter_id AND d.restored_at IS NULL)
   GROUP BY p.chapter_id HAVING COUNT(*) = 1`;

module.exports = {
  version: 431,
  up(db) {
    for (const [table, extra] of [['figure_scenes', ''], ['figure_events', ' AND manually_edited = 0']]) {
      db.prepare(`WITH einziger AS (${EINZIGER})
        UPDATE ${table} SET page_id = (SELECT e.page_id FROM einziger e WHERE e.chapter_id = ${table}.chapter_id)
         WHERE page_id IS NULL${extra} AND chapter_id IN (SELECT chapter_id FROM einziger)`).run();
    }
  },
};
