const { db } = require('../connection');
const { figIdMaps, _cleanRefName, enrichBelegWithIds, relationKey } = require('./refs');
const { RELATION } = require('../manual-fields');
const { loadSuppressedRelationKeys } = require('./relation-edits');
const { manualFieldSet, parseKiWerte, protectionColumns } = require('./fields');
const { normNaehe } = require('../../lib/relation-naehe');
require('../migrations');
const { usablePageRef } = require('../../lib/ungrouped-chapter');
const { pageIdInChapter, chapterIdByName } = require('../write-helpers');
const { structuredDatum } = require('../event-datum');

// Spalten eines Ereignisses der Analyse, ohne Figur, Bedeutung und Reihenfolge.
const EVENT_COLS = ['datum', 'datum_label', 'datum_year', 'datum_month', 'datum_day', 'datum_ende_year', 'datum_ende_month',
  'datum_ende_day', 'story_tag', 'datum_unsicher', 'ereignis', 'typ', 'subtyp', 'chapter_id', 'page_id'];
const _insEvent = db.prepare(`INSERT INTO figure_events (figure_id, bedeutung, sort_order, ${EVENT_COLS.join(', ')})
  VALUES (@figure_id, @bedeutung, @sort_order, ${EVENT_COLS.map(c => `@${c}`).join(', ')})`);

/** Gemeldetes Ereignis → Spalten. Strukturierte Datumsfelder liefert der KI-Pass mit;
 *  structuredDatum normalisiert sie und zieht parseDatum als Fallback bei. */
function eventCols(ev, chapterId, pageId) {
  const sd = structuredDatum(ev);
  return { ...sd, datum: ev.datum || sd.datum_label || '', ereignis: ev.ereignis || '', typ: ev.typ || 'persoenlich',
    chapter_id: chapterId, page_id: pageId };
}

/** Ereignis an einer Figur anlegen. Gemeinsam für Voll- und Delta-Lauf, Transaktion beim Aufrufer. */
function insertFigureEvent(figureId, cols, bedeutung, sortOrder) {
  _insEvent.run({ ...cols, figure_id: figureId, bedeutung: bedeutung || null, sort_order: sortOrder });
}

// Ersetzt alle Lebensereignisse für ein Buch/User anhand von fig_id-basierten Assignments.
// assignments: [{ fig_id: "fig_1", lebensereignisse: [...] }]
// manually_edited=1 schützt vor Re-Run-Overwrite.
function updateFigurenEvents(bookId, assignments, userEmail, idMaps) {
  db.transaction(() => {
    const { rows: figRows, byFigId: figIdToRowId } = figIdMaps(bookId, userEmail);
    if (!figRows.length) return;

    // Nur aktive Figuren: eine ausgemusterte (stale) bekommt im Lauf keine neuen
    // Ereignisse — loeschte man ihre alten, verloere sie ihren Lebenslauf, waehrend
    // sie im Katalog unter „nicht mehr im Text" weiter steht (gleiche Haltung wie
    // rebuildFigureAppearances, das ihr die Kapitel laesst).
    const delEvt = db.prepare(
      'DELETE FROM figure_events WHERE figure_id = ? AND manually_edited = 0 AND figure_id IN (SELECT id FROM figures WHERE stale = 0)'
    );
    for (const row of figRows) delEvt.run(row.id);

    for (const assignment of assignments) {
      const rowId = figIdToRowId[assignment.fig_id];
      if (!rowId) continue;
      for (let j = 0; j < (assignment.lebensereignisse || []).length; j++) {
        const ev = assignment.lebensereignisse[j];
        const evKapitel = _cleanRefName(ev.kapitel);
        const evSeite = _cleanRefName(ev.seite);
        const chId = chapterIdByName(idMaps?.chNameToId, evKapitel);
        // LLM-Halluzination: seite === kapitel (Kapitelname statt Seitentitel, ausser
        // das Kapitel hat einen gleichnamigen Abschnitt) oder Ersatzname für
        // Abschnitte ohne Kapitel → seite nullen.
        const effSeite = usablePageRef(evSeite, evKapitel, chId, idMaps?.pageNameToIdByChapter);
        const pageId = effSeite
          ? pageIdInChapter(idMaps?.pageNameToIdByChapter, chId, effSeite)
          : null;
        insertFigureEvent(rowId, eventCols(ev, chId, pageId), ev.bedeutung, j);
      }
    }
  })();
}

// Sozialschicht + Machtverhältnis für bestehende Figuren/Beziehungen nachträglich setzen.
// figurenSoziogramm: [{ fig_id, sozialschicht }]
// beziehungenMacht:  [{ from_fig_id, to_fig_id, machtverhaltnis }]
// Eine vom Autor geänderte Sozialschicht und ein von ihm gesetztes Machtverhältnis
// (jeweils manual_fields) fasst die Analyse nicht an — gleiche Regel wie saveFigurenToDb.
function updateFigurenSoziogramm(bookId, figurenSoziogramm, beziehungenMacht, userEmail) {
  db.transaction(() => {
    const selFig = db.prepare(
      'SELECT id, manually_edited, manual_fields, ki_werte FROM figures WHERE book_id = ? AND fig_id = ? AND user_email IS ?');
    const updFig = db.prepare('UPDATE figures SET sozialschicht = ? WHERE id = ?');
    const updKi = db.prepare('UPDATE figures SET ki_werte = ? WHERE id = ?');
    for (const f of (figurenSoziogramm || [])) {
      const row = selFig.get(bookId, f.fig_id, userEmail || null);
      if (!row) continue;
      const manual = manualFieldSet(row);
      if (!manual.has('sozialschicht')) updFig.run(f.sozialschicht || null, row.id);
      else if (f.sozialschicht) {
        updKi.run(protectionColumns(manual, { ...parseKiWerte(row), sozialschicht: f.sozialschicht }).ki_werte, row.id);
      }
    }
    // figure_relations.from_fig_id/to_fig_id sind INTEGER (figures.id) — Lookup TEXT → INTEGER.
    const { byFigId: figIdToRowId } = figIdMaps(bookId, userEmail);
    const selRel = db.prepare(
      'SELECT id, origin, manual_fields FROM figure_relations WHERE book_id = ? AND from_fig_id = ? AND to_fig_id = ? AND user_email IS ?'
    );
    const updRel = db.prepare('UPDATE figure_relations SET machtverhaltnis = ? WHERE id = ?');
    for (const bz of (beziehungenMacht || [])) {
      const fromId = figIdToRowId[bz.from_fig_id];
      const toId   = figIdToRowId[bz.to_fig_id];
      if (fromId == null || toId == null) continue;
      for (const r of selRel.all(bookId, fromId, toId, userEmail || null)) {
        if (r.origin === 'ki' || (bz.machtverhaltnis != null && !RELATION.fieldSet(r).has('machtverhaltnis'))) {
          updRel.run(bz.machtverhaltnis ?? null, r.id);
        }
      }
    }
  })();
}

/** Fügt kapitelübergreifende Beziehungen zur figure_relations-Tabelle hinzu,
 *  ohne bestehende zu löschen. Strenge Dedup: pro ungeordnetem Paar (A,B)
 *  höchstens EINE Beziehung – wenn zwischen bz.von und bz.zu schon irgendeine
 *  Relation existiert, wird die neue verworfen. Zusätzlich: beide fig_ids
 *  müssen in figures existieren.
 *  @returns {Array<{ von, zu, typ, grund }>} nicht gespeicherte Einträge */
function addFigurenBeziehungen(bookId, beziehungen, userEmail, idMaps) {
  const em = userEmail || null;
  // Lookup TEXT-fig_id → INTEGER figures.id (FK-Target seit Mig 72).
  const { byFigId: figIdToRowId } = figIdMaps(bookId, em);
  const pairOf = db.prepare(
    'SELECT typ FROM figure_relations WHERE book_id = ? AND ((from_fig_id = ? AND to_fig_id = ?) OR (from_fig_id = ? AND to_fig_id = ?)) AND user_email IS ?'
  );
  const ins = db.prepare(
    'INSERT INTO figure_relations (book_id, from_fig_id, to_fig_id, typ, beschreibung, machtverhaltnis, naehe, belege, user_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  // Vom Autor verworfene KI-Kanten (Löschmarke, ./relation-edits.js) kommen nicht wieder;
  // ein besetztes Paar — auch durch eine Kante des Autors — sperrt pairOf unten.
  const suppressed = loadSuppressedRelationKeys(bookId, em);
  const abgelehnt = [];
  const ablehnen = (bz, grund) => { abgelehnt.push({ von: bz.von, zu: bz.zu, typ: bz.typ, grund }); };
  db.transaction(() => {
    const seenInBatch = new Set();
    for (const bz of beziehungen) {
      if (!bz.von || !bz.zu || !bz.typ) { ablehnen(bz, 'Figur oder Typ fehlt'); continue; }
      if (bz.von === bz.zu) { ablehnen(bz, 'dieselbe Figur'); continue; }
      const fromId = figIdToRowId[bz.von];
      const toId   = figIdToRowId[bz.zu];
      if (fromId == null || toId == null) { ablehnen(bz, 'Figur unbekannt'); continue; }
      if (suppressed.has(relationKey(fromId, toId, bz.typ))) { ablehnen(bz, 'vom Autor verworfen'); continue; }
      const [a, b] = bz.von < bz.zu ? [bz.von, bz.zu] : [bz.zu, bz.von];
      const key = `${a}|${b}`;
      const besetzt = pairOf.get(bookId, fromId, toId, toId, fromId, em);
      if (seenInBatch.has(key) || besetzt) { ablehnen(bz, `Paar schon verbunden: ${besetzt?.typ || '?'}`); continue; }
      const belegeArr = Array.isArray(bz.belege)
        ? bz.belege.filter(x => x && (x.kapitel || x.seite))
            .slice(0, 5)
            .map(x => enrichBelegWithIds(x, idMaps))
        : [];
      const belege = belegeArr.length ? JSON.stringify(belegeArr) : null;
      ins.run(bookId, fromId, toId, bz.typ, bz.beschreibung || null, bz.machtverhaltnis ?? null, normNaehe(bz.naehe), belege, em);
      seenInBatch.add(key);
    }
  })();
  return abgelehnt;
}

module.exports = { EVENT_COLS, eventCols, insertFigureEvent, updateFigurenEvents, updateFigurenSoziogramm, addFigurenBeziehungen };
