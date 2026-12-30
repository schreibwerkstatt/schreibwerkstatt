'use strict';
// Delta-Lauf der Komplettanalyse: was der Katalog eines Users zu bestimmten Abschnitten
// führt. Lesepfad des Prompts (public/js/prompts/komplett/delta.js); jede Zeile trägt ihre
// id, damit die Antwort sie benennen kann. Ausgemustertes (`stale`) fehlt.
const { db } = require('./connection');
require('./migrations');
const { inClause } = require('../lib/validate');
const { activeFigureSql } = require('./figures/active');
const { manualFieldSet: figurFelder } = require('./figures/fields');
const { manualFieldSet: ortFelder } = require('./location-fields');
const { FACT, RELATION } = require('./manual-fields');
const { listDeltaSongs } = require('./komplett-delta-songs');
const { factPageIds } = require('./world-fact-write');

function _bridge(sql, ids, key, val) {
  const out = new Map();
  if (!ids.length) return out;
  const c = inClause(ids);
  for (const r of db.prepare(`${sql} IN ${c.sql}`).all(...c.values)) {
    if (!out.has(r[key])) out.set(r[key], []);
    out.get(r[key]).push(r[val]);
  }
  return out;
}

/** figure_events führt ein gemeinsames Ereignis je Figur als eigene Zeile. Für den Abgleich
 *  ist es eines: gleicher Abschnitt, Wortlaut und Datum → ein Eintrag unter der ersten id,
 *  `ids` und `figuren` nennen alle. Gepflegte Zeilen bleiben für sich. */
function _groupEvents(rows) {
  const groups = new Map();
  for (const { figure_id, ...e } of rows) {
    const key = JSON.stringify([e.page_id, e.ereignis, e.datum, e.typ, e.subtyp, e.gepflegt ? e.id : 0]);
    const g = groups.get(key);
    if (g) { g.ids.push(e.id); g.figuren.push(figure_id); } else groups.set(key, { ...e, ids: [e.id], figuren: [figure_id] });
  }
  return [...groups.values()];
}

/** `geschuetzt`: Felder dieser Zeile, die der Autor geändert hat; `gepflegt`: alle davon —
 *  dann hat der Lauf an dem Eintrag nichts abzugleichen. */
const _schutz = (fieldSet) => ({ manually_edited, manual_fields, ...e }) => {
  const manual = fieldSet({ manually_edited, manual_fields });
  const felder = Object.keys(e).filter(k => k !== 'id' && k !== 'name');
  const geschuetzt = felder.filter(k => manual.has(k));
  return { ...e, geschuetzt, gepflegt: geschuetzt.length === felder.length };
};

/** Ein Fakt mit dem Wortlaut des Autors ist im Ganzen gesperrt: die Kategorie ordnet nur ein,
 *  was da steht. Sonst sperrt höchstens die Kategorie. */
function _faktSchutz({ manually_edited, manual_fields, ...f }) {
  const manual = FACT.fieldSet({ manually_edited, manual_fields });
  return { ...f, geschuetzt: manual.has('kategorie') ? ['kategorie'] : [], gepflegt: manual.has('fakt') };
}

function _kantenSchutz({ origin, manual_fields, ...r }) {
  const manual = RELATION.fieldSet({ origin, manual_fields });
  return { ...r, geschuetzt: [...manual], gepflegt: manual.size === RELATION.fields.length };
}

/**
 * @param {number[]} pageIds  Abschnitte eines Blocks
 * @returns {{ szenen, ereignisse, fakten, figuren, orte, beziehungen, songs }}
 *   figuren/orte: jene, die in diesen Abschnitten vorkommen (Szenen, Ereignisse,
 *   Erwähnungen), mit ihren heutigen Feldwerten. beziehungen/songs: buchweit, zum
 *   Abgleich gegen Doppeltes; `imBlock` = beide Figuren kommen hier vor, änderbar.
 */
function loadDeltaBestand(bookId, userEmail, pageIds) {
  const bid = parseInt(bookId), email = userEmail || null;
  const p = inClause(pageIds);

  const szenen = db.prepare(`
    SELECT id, page_id, titel, wertung, kommentar FROM figure_scenes
     WHERE book_id = ? AND user_email IS ? AND stale = 0 AND page_id IN ${p.sql}
     ORDER BY sort_order, id`).all(bid, email, ...p.values);
  const sceneIds = szenen.map(s => s.id);
  const figsOf = _bridge(`SELECT sf.scene_id, sf.figure_id FROM scene_figures sf JOIN figures f ON f.id = sf.figure_id
    WHERE ${activeFigureSql('f')} AND sf.scene_id`, sceneIds, 'scene_id', 'figure_id');
  const orteOf = _bridge(`SELECT sl.scene_id, sl.location_id FROM scene_locations sl JOIN locations l ON l.id = sl.location_id
    WHERE l.stale = 0 AND sl.scene_id`, sceneIds, 'scene_id', 'location_id');
  for (const s of szenen) { s.figuren = figsOf.get(s.id) || []; s.orte = orteOf.get(s.id) || []; }

  const ereignisse = _groupEvents(db.prepare(`
    SELECT e.id, e.page_id, e.figure_id, e.datum, e.datum_label, e.datum_year, e.datum_month, e.datum_day,
           e.datum_ende_year, e.datum_ende_month, e.datum_ende_day, e.story_tag, e.datum_unsicher, e.typ, e.subtyp, e.ereignis,
           e.manually_edited AS gepflegt
      FROM figure_events e JOIN figures f ON f.id = e.figure_id
     WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')} AND e.page_id IN ${p.sql}
     ORDER BY e.page_id, e.id`).all(bid, email, ...p.values));
  const fakten = db.prepare(`
    SELECT id, kategorie, subjekt, fakt, manually_edited, manual_fields FROM world_facts
     WHERE book_id = ? AND user_email IS ? AND id IN (SELECT fact_id FROM world_fact_pages WHERE page_id IN ${p.sql})
     ORDER BY sort_order, id`).all(bid, email, ...p.values).map(_faktSchutz);
  // `page_ids`: nur die Beleg-Abschnitte dieses Blocks, die anderen sieht das Modell nicht.
  const belege = factPageIds(bid, email);
  for (const f of fakten) f.page_ids = pageIds.filter(id => belege.get(f.id)?.includes(id));

  const mentioned = db.prepare(`SELECT DISTINCT figure_id FROM page_figure_mentions WHERE page_id IN ${p.sql}`)
    .all(...p.values).map(r => r.figure_id);
  const figIds = new Set([...mentioned, ...ereignisse.flatMap(e => e.figuren), ...szenen.flatMap(s => s.figuren)]);
  const genannteOrte = db.prepare(`SELECT DISTINCT location_id FROM page_location_mentions WHERE page_id IN ${p.sql}`)
    .pluck().all(...p.values);
  const ortIds = new Set([...genannteOrte, ...szenen.flatMap(s => s.orte)]);
  const figuren = db.prepare(`
    SELECT f.id, f.name, f.beruf, f.wohnadresse, f.geburtstag, f.aeusseres, f.stimme, f.hintergrund, f.rolle,
           f.motivation, f.konflikt, f.beschreibung, f.sozialschicht, f.manually_edited, f.manual_fields
      FROM figures f WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')}
     ORDER BY f.sort_order, f.id`).all(bid, email).filter(f => figIds.has(f.id)).map(_schutz(figurFelder));
  const orte = db.prepare(`
    SELECT id, name, beschreibung, stimmung, land, manually_edited, manual_fields
      FROM locations WHERE book_id = ? AND user_email IS ? AND stale = 0
     ORDER BY sort_order, id`).all(bid, email).filter(o => ortIds.has(o.id)).map(_schutz(ortFelder));

  const beziehungen = db.prepare(`
    SELECT r.id, r.from_fig_id AS von, r.to_fig_id AS zu, r.typ, r.beschreibung, r.naehe, r.machtverhaltnis,
           r.origin, r.manual_fields FROM figure_relations r
      JOIN figures a ON a.id = r.from_fig_id JOIN figures b ON b.id = r.to_fig_id
     WHERE r.book_id = ? AND r.user_email IS ? AND ${activeFigureSql('a')} AND ${activeFigureSql('b')}
     ORDER BY r.id`).all(bid, email).map(_kantenSchutz)
    .map(r => ({ ...r, imBlock: figIds.has(r.von) && figIds.has(r.zu) }));
  const songs = listDeltaSongs(bid, email);
  return { szenen, ereignisse, fakten, figuren, orte, beziehungen, songs };
}

/** Alles, womit ein neuer Eintrag doppelt sein könnte (routes/jobs/komplett/delta/dubletten.js):
 *  buchweit, nur Aktives, Aussagen ohne die vom Autor verworfenen. `kapitelVon`: Kapitel je
 *  Abschnitt, für Szenen, die nur ihr Kapitel kennen. */
function loadDublettenBestand(bookId, userEmail) {
  const args = [parseInt(bookId), userEmail || null];
  const belege = factPageIds(...args);
  return {
    kapitelVon: new Map(db.prepare('SELECT page_id, chapter_id FROM pages WHERE book_id = ?').raw().all(args[0])),
    figuren: db.prepare(`SELECT id, name, typ, beruf, geburtstag, geschlecht, beschreibung FROM figures f
       WHERE book_id = ? AND user_email IS ? AND ${activeFigureSql('f')} ORDER BY sort_order, id`).all(...args),
    elternKanten: db.prepare(`SELECT from_fig_id AS von, to_fig_id AS zu, typ FROM figure_relations
       WHERE book_id = ? AND user_email IS ? AND typ IN ('elternteil', 'kind')`).all(...args),
    orte: db.prepare(`SELECT id, name, typ, beschreibung, parent_id FROM locations
       WHERE book_id = ? AND user_email IS ? AND stale = 0 ORDER BY sort_order, id`).all(...args),
    szenen: db.prepare(`SELECT id, page_id, chapter_id, titel, kommentar FROM figure_scenes
       WHERE book_id = ? AND user_email IS ? AND stale = 0 ORDER BY sort_order, id`).all(...args),
    ereignisse: _groupEvents(db.prepare(`SELECT e.id, e.page_id, e.figure_id, e.datum, e.datum_label, e.datum_year, e.datum_unsicher,
         e.typ, e.subtyp, e.ereignis, e.manually_edited AS gepflegt
        FROM figure_events e JOIN figures f ON f.id = e.figure_id
       WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')} ORDER BY e.page_id, e.id`).all(...args)),
    fakten: db.prepare('SELECT id, subjekt, fakt FROM world_facts WHERE book_id = ? AND user_email IS ? ORDER BY sort_order, id')
      .all(...args).map(f => ({ ...f, page_ids: belege.get(f.id) || [] })),
  };
}

module.exports = { loadDeltaBestand, loadDublettenBestand };
