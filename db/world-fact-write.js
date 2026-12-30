'use strict';
// Welt-Fakten schreiben: der gemeinsame Kern von Volllauf (world-facts.js#saveFaktenToDb)
// und Delta-Lauf (komplett-delta-katalog.js#saveDeltaFacts). Anlegen, Belege verknüpfen
// und lösen, Entscheide des Autors. Ohne eigene Transaktion, die öffnet der Aufrufer.
//
// Belege: `world_fact_pages` nennt jeden Abschnitt, der die Aussage trägt. Die Kapitel-
// Brücke (`world_fact_chapters`, `manual = 0`) folgt daraus und führt zusätzlich Kapitel,
// deren Abschnitt sich nicht auflösen liess. `seite_label` ist nur die Anzeige.
const { db } = require('./connection');
require('./migrations');
const { NOW_ISO_SQL } = require('./now');
const { inClause } = require('../lib/validate');
const { factKey } = require('../lib/world-fact-key');
const { FACT } = require('./manual-fields');

const _ins = db.prepare(`INSERT INTO world_facts (book_id, user_email, kategorie, subjekt, fakt, seite_label, sort_order, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})`);
const _insPage = db.prepare('INSERT OR IGNORE INTO world_fact_pages (fact_id, page_id) VALUES (?, ?)');
const _insChapter = db.prepare('INSERT OR IGNORE INTO world_fact_chapters (fact_id, chapter_id) VALUES (?, ?)');
const _delChapter = db.prepare('DELETE FROM world_fact_chapters WHERE fact_id = ? AND chapter_id = ? AND manual = 0');
const _chapters = db.prepare('SELECT chapter_id FROM world_fact_chapters WHERE fact_id = ?').pluck();
// Leseposition grob über Kapitel und Abschnitt: bestimmt nur, welchen Beleg die Anzeige nennt.
const _pages = db.prepare(`SELECT p.page_id, p.page_name, p.chapter_id FROM world_fact_pages fp
    JOIN pages p ON p.page_id = fp.page_id LEFT JOIN chapters c ON c.chapter_id = p.chapter_id
   WHERE fp.fact_id = ? ORDER BY c.position, p.position, p.page_id`);

/** Analyse-Fakt anlegen → id. Belege setzt linkFact. */
function insertAnalysedFact(bookId, userEmail, { kategorie, subjekt, fakt, seite }, sortOrder) {
  return Number(_ins.run(bookId, userEmail || null, kategorie, subjekt, fakt, seite || null, sortOrder).lastInsertRowid);
}

/** Gepflegte Fakten eines Laufs nachführen: ungeschützte Felder folgen der Analyse. Steht die
 *  bisherige Aussage weiter im Buch (`keys`), bestimmt sie, sonst die erste ähnliche.
 *  @returns {(factId, key, e) => void} */
function curatedRefresher(bookId, userEmail, keys) {
  const rows = new Map(db.prepare(`SELECT id, subjekt, fakt, manually_edited, manual_fields FROM world_facts
    WHERE book_id = ? AND user_email IS ? AND manually_edited = 1`).all(bookId, userEmail || null).map(r => [r.id, r]));
  const upd = db.prepare(`UPDATE world_facts SET kategorie = COALESCE(@kategorie, kategorie), subjekt = IIF(@wortlaut, @subjekt, subjekt),
    fakt = IIF(@wortlaut, @fakt, fakt), updated_at = ${NOW_ISO_SQL} WHERE id = @id`);
  return (factId, key, e) => {
    const row = rows.get(factId);
    if (!row) return;
    const eigen = factKey(row.subjekt, row.fakt);
    if (key !== eigen && keys.has(eigen)) return;
    rows.delete(factId);
    const manual = FACT.fieldSet(row), wortlaut = key !== eigen && !manual.has('fakt');
    if (!wortlaut && manual.has('kategorie')) return;
    upd.run({ id: factId, wortlaut: wortlaut ? 1 : 0, subjekt: e.subjekt, fakt: e.fakt, kategorie: manual.has('kategorie') ? null : e.kategorie });
  };
}

/** Verschobener Abschnitt: liegt ein Beleg in einem Kapitel, das die Brücke nicht nennt,
 *  gelten für sie nur noch die Kapitel der Belege. */
function _followMoves(factId) {
  const belegt = new Set(_pages.all(factId).map(p => p.chapter_id).filter(c => c != null));
  const da = new Set(_chapters.all(factId));
  if ([...belegt].every(c => da.has(c))) return;
  for (const c of da) if (!belegt.has(c)) _delChapter.run(factId, c);
  for (const c of belegt) _insChapter.run(factId, c);
}

/** Belege ergänzen; `chapterIds` auch ohne aufgelösten Abschnitt. */
function linkFact(factId, { pageIds = [], chapterIds = [] }) {
  _followMoves(factId);
  for (const id of pageIds) _insPage.run(factId, id);
  for (const id of chapterIds) _insChapter.run(factId, id);
}

const factChapterIds = (factId) => _chapters.all(factId);

/** Kapitel nach einem Verschieben (page-chapter-follow.js); vom Autor gesetzte bleiben. */
function setFactChapters(factId, { dazu, weg }) {
  for (const id of weg) _delChapter.run(factId, id);
  for (const id of dazu) _insChapter.run(factId, id);
}

/** Belege in `pageIds` lösen. Ein Kapitel ohne weiteren Beleg fällt aus der Brücke, die
 *  Anzeige nennt den ersten verbliebenen. → bleibt die Aussage belegt? */
function unlinkFact(factId, pageIds) {
  _followMoves(factId);
  const weg = new Set(pageIds);
  const alle = _pages.all(factId), rest = alle.filter(p => !weg.has(p.page_id));
  const c = inClause(pageIds);
  db.prepare(`DELETE FROM world_fact_pages WHERE fact_id = ? AND page_id IN ${c.sql}`).run(factId, ...c.values);
  const belegt = new Set(rest.map(p => p.chapter_id));
  for (const p of alle) if (weg.has(p.page_id) && p.chapter_id != null && !belegt.has(p.chapter_id)) _delChapter.run(factId, p.chapter_id);
  const label = db.prepare('SELECT seite_label FROM world_facts WHERE id = ?').pluck().get(factId);
  if (!rest.some(p => p.page_name === label)) {
    db.prepare('UPDATE world_facts SET seite_label = ? WHERE id = ?').run(rest[0]?.page_name || null, factId);
  }
  return rest.length > 0 || _chapters.all(factId).length > 0;
}

/** Abschnitte, die eine Aussage belegen: Map fact_id → [page_id]. */
function factPageIds(bookId, userEmail) {
  const out = new Map();
  for (const r of db.prepare(`SELECT fp.fact_id, fp.page_id FROM world_fact_pages fp JOIN world_facts f ON f.id = fp.fact_id
      WHERE f.book_id = ? AND f.user_email IS ? ORDER BY fp.fact_id, fp.page_id`).all(bookId, userEmail || null)) {
    if (!out.has(r.fact_id)) out.set(r.fact_id, []);
    out.get(r.fact_id).push(r.page_id);
  }
  return out;
}

/** Was der Autor zu einer Aussage entschieden hat. `matches`: Ähnlichkeits-Treffer
 *  (komplett/world-facts-match.js), nachrangig zum exakten Schlüssel.
 *  @returns {(key) => number|false|null}  id des gepflegten Fakts, der sie trägt oder
 *    ersetzt · false = verworfen · null = nichts entschieden */
function authorDecisions(bookId, userEmail, matches) {
  const args = [bookId, userEmail || null];
  const gepflegt = db.prepare('SELECT id, subjekt, fakt FROM world_facts WHERE book_id = ? AND user_email IS ? AND manually_edited = 1').all(...args);
  const byKey = new Map(gepflegt.map(r => [factKey(r.subjekt, r.fakt), r.id])), ids = new Set(gepflegt.map(r => r.id));
  const suppressed = new Map(db.prepare('SELECT fact_key, replaced_by FROM world_fact_suppressions WHERE book_id = ? AND user_email IS ?')
    .all(...args).map(r => [r.fact_key, r.replaced_by]));
  for (const [k, m] of matches || []) if (!suppressed.has(k)) suppressed.set(k, m?.target ?? null);
  return (key) => {
    if (byKey.has(key)) return byKey.get(key);
    if (!suppressed.has(key)) return null;
    // Ein Ersatz, der nicht mehr gepflegt ist, gilt als verworfen.
    const t = suppressed.get(key);
    return t != null && ids.has(t) ? t : false;
  };
}

module.exports = { insertAnalysedFact, curatedRefresher, linkFact, unlinkFact, factChapterIds, setFactChapters, factPageIds, authorDecisions };
