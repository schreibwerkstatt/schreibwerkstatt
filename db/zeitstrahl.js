'use strict';
// Konsolidierter Zeitstrahl (`zeitstrahl_events`): Full-Replace der
// AI-generierten Ereignisse pro (Buch, User). User-kuratierte Zeilen
// (manually_edited=1) bleiben ueber Re-Runs hinweg erhalten; findet die Analyse
// ihr Ereignis wieder, pflegt sie Anker und ungeschuetzte Felder weiter.

const { db } = require('./connection');
// Prepared Statements dieses Moduls sitzen auf migrierten Spalten — die
// Migrationen muessen vor dem Anlegen gelaufen sein.
require('./migrations');
// TEXT-fig_id → INTEGER figures.id: der Lookup liegt bei den Figuren
// (db/figures/refs.js), nicht als eigene Kopie hier.
const { figIdMaps } = require('./figures/refs');
const { usablePageRef } = require('../lib/ungrouped-chapter');
const { inClause } = require('../lib/validate');
const { NOW_ISO_SQL } = require('./now');
const { requireUserEmail: _requireUserEmail, pageIdInChapter, pageIdAnywhere, chapterIdByName } = require('./write-helpers');
const { toRefString: _toRefString } = require('./write-helpers');
// Strukturierte Datums-Felder aus AI-Output extrahieren — SSoT in
// db/event-datum.js, geteilt mit dem figure_events-Schreibpfad.
const _structuredDatum = require('./event-datum').structuredDatum;
const { EVENT } = require('./manual-fields');
const { matchCuratedEvents, refreshCuratedEvent } = require('./zeitstrahl-curated');
const { nameKey } = require('../public/js/shared/fold-sharp-s.js');

// Ersetzt den gesamten KI-Bestand für book/user.
// ereignisse: Array aus KI-Antwort [{datum, ereignis, typ, bedeutung, kapitel[], seiten[], figuren[]}];
//   optional `chapter_ids[]`/`page_ids[]` — IDs, die der Aufrufer schon kennt (P6:
//   aus figure_events). Sie gelten vor der Namensauflösung, weil ein Name, den
//   zwei Kapitel tragen, in chNameToId fehlt.
// chNameToId: optionaler Map Kapitelname → chapter_id für stabile ID-Referenzen.
// pageNameToIdByChapter: optionaler Map chapter_id → (page_name → page_id) für
// kapitel-scoped Auflösung der seiten-Einträge. Fehlt er, bleiben page_ids leer.
// opts.groupKey: cards/ereignisse/model.js#eventGroupKey (über die ESM-Brücke). Mit
//   ihm erkennt der Save KI-Ereignisse, die der Autor schon bearbeitet hat
//   (./zeitstrahl-curated.js), und legt sie nicht ein zweites Mal an. Ohne ihn
//   entfällt der Abgleich.
function saveZeitstrahlEvents(bookId, userEmail, ereignisse, chNameToId = {}, pageNameToIdByChapter = null, opts = {}) {
  const email = _requireUserEmail(userEmail, 'saveZeitstrahlEvents');
  const groupKey = typeof opts.groupKey === 'function' ? opts.groupKey : null;
  db.transaction(() => {
    const daten = ereignisse.map(_structuredDatum);
    const gepflegt = groupKey ? matchCuratedEvents(bookId, email, ereignisse, daten, groupKey) : new Map();
    // Nur AI-generierte Rows (manually_edited=0) ersetzen — user-kuratierte
    // Events bleiben über Re-Runs hinweg erhalten. CASCADE löscht ihre Child-
    // Rows (chapters/pages/figures) mit; AI-Re-Run baut sie neu auf.
    db.prepare(
      'DELETE FROM zeitstrahl_events WHERE book_id = ? AND user_email = ? AND manually_edited = 0'
    ).run(bookId, email);
    const ins = db.prepare(`INSERT INTO zeitstrahl_events
      (book_id, user_email, datum, datum_label,
       datum_year, datum_month, datum_day,
       datum_ende_year, datum_ende_month, datum_ende_day,
       story_tag, datum_unsicher, ereignis, typ, subtyp, bedeutung, sort_order, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO_SQL})`);
    const insZec = db.prepare('INSERT INTO zeitstrahl_event_chapters (event_id, chapter_id, sort_order) VALUES (?, ?, ?)');
    const insZep = db.prepare('INSERT INTO zeitstrahl_event_pages    (event_id, page_id, sort_order)    VALUES (?, ?, ?)');
    const insZef = db.prepare('INSERT INTO zeitstrahl_event_figures  (event_id, figure_id, figur_name, sort_order) VALUES (?, ?, ?, ?)');
    // Treffen zwei KI-Ereignisse dieselbe gepflegte Zeile, sammelt sie die Anker beider.
    const ankerVon = {
      chapters: db.prepare('SELECT chapter_id FROM zeitstrahl_event_chapters WHERE event_id = ?').pluck(),
      pages: db.prepare('SELECT page_id FROM zeitstrahl_event_pages WHERE event_id = ?').pluck(),
      figures: db.prepare("SELECT figure_id, figur_name FROM zeitstrahl_event_figures WHERE event_id = ?"),
    };
    // figures-Lookup TEXT-fig_id → INTEGER figures.id (FK-Target seit Mig 73).
    const { rows: figRows, byFigId: figIdToRowId } = figIdMaps(bookId, userEmail);
    const figNameToRowId = {};
    const figKey = (rowId, name) => `${rowId ?? ''}|${nameKey(name)}`;
    for (const r of figRows) {
      for (const n of [r.name, r.kurzname]) {
        if (n) figNameToRowId[nameKey(n)] = r.id;
      }
    }
    const _ids = (v) => (Array.isArray(v) ? v : []).map(x => Number(x)).filter(x => Number.isInteger(x) && x > 0);
    for (let i = 0; i < ereignisse.length; i++) {
      const ev = ereignisse[i];
      const sd = daten[i];
      const treffer = gepflegt.get(i);
      if (treffer) refreshCuratedEvent(treffer, ev, sd, i);
      const eventId = treffer ? treffer.row.id : ins.run(
        bookId, email,
        ev.datum || sd.datum_label || '', sd.datum_label,
        sd.datum_year, sd.datum_month, sd.datum_day,
        sd.datum_ende_year, sd.datum_ende_month, sd.datum_ende_day,
        sd.story_tag, sd.datum_unsicher,
        ev.ereignis || '', ev.typ || 'persoenlich', sd.subtyp, ev.bedeutung || null,
        i
      ).lastInsertRowid;

      const rawKapitel = Array.isArray(ev.kapitel) ? ev.kapitel : (ev.kapitel ? [ev.kapitel] : []);
      const kapitelArr = rawKapitel.map(_toRefString).filter(Boolean);
      const chapIds = [..._ids(ev.chapter_ids), ...kapitelArr.map(n => chapterIdByName(chNameToId, n)).filter(id => id != null)];
      const seenChap = new Set(treffer ? ankerVon.chapters.all(eventId) : []);
      let j = 0;
      for (const cid of chapIds) {
        if (seenChap.has(cid)) continue;
        seenChap.add(cid);
        insZec.run(eventId, cid, j++);
      }

      const rawSeiten = Array.isArray(ev.seiten) ? ev.seiten : [];
      const seitenArr = rawSeiten.map(_toRefString).filter(Boolean);
      // Seiten auflösen: erst kapitel-scoped, dann Unambiguous-Match.
      // Halluzinations-Check: seite === kapitel → skip, ausser eines der Kapitel hat
      // einen gleichnamigen Abschnitt (lib/ungrouped-chapter.js#usablePageRef).
      const seenPage = new Set(treffer ? ankerVon.pages.all(eventId) : []);
      j = 0;
      for (const pid of _ids(ev.page_ids)) {
        if (seenPage.has(pid)) continue;
        seenPage.add(pid);
        insZep.run(eventId, pid, j++);
      }
      if (pageNameToIdByChapter) {
        for (const seite of seitenArr) {
          if (!usablePageRef(seite, kapitelArr, chapIds, pageNameToIdByChapter)) continue;
          let pid = null;
          for (const chId of chapIds) {
            pid = pageIdInChapter(pageNameToIdByChapter, chId, seite);
            if (pid) break;
          }
          if (pid == null) pid = pageIdAnywhere(pageNameToIdByChapter, seite);
          if (pid != null && !seenPage.has(pid)) {
            seenPage.add(pid);
            insZep.run(eventId, pid, j++);
          }
        }
      }

      // figuren: [{id, name, typ}] oder ["Name"]. id (TEXT-fig_id) per Lookup auf
      // INTEGER figures.id auflösen; Strings via Name-Lookup; figur_name als
      // Snapshot wenn kein figures-Match.
      const rawFiguren = Array.isArray(ev.figuren) ? ev.figuren : [];
      const seenFig = new Set(treffer ? ankerVon.figures.all(eventId).map(r => figKey(r.figure_id, r.figur_name)) : []);
      j = 0;
      for (const f of rawFiguren) {
        if (f == null) continue;
        let name = null, rowId = null;
        if (typeof f === 'string') {
          name = f.trim() || null;
          if (name) rowId = figNameToRowId[nameKey(name)] ?? null;
        } else if (typeof f === 'object') {
          name = (f.name || f.kurzname || '').trim() || null;
          if (f.id) rowId = figIdToRowId[String(f.id)] ?? null;
          if (rowId == null && name) rowId = figNameToRowId[nameKey(name)] ?? null;
        }
        if (!name && rowId == null) continue;
        const key = figKey(rowId, name);
        if (seenFig.has(key)) continue;
        seenFig.add(key);
        insZef.run(eventId, rowId, name, j++);
      }
    }
  })();
}

/** Lebensereignisse aller Figuren eines Buchs als Eingabe der Zeitstrahl-
 *  Konsolidierung (Komplettanalyse P6), chronologisch sortiert (Ereignisse ohne
 *  Jahr ans Ende) — mit Kapitel-/Seiten-IDs und ihren Namen (die IDs tragen den
 *  Anker, die Namen braucht nur der Konsolidierungs-Prompt). Der Namens-JOIN auf
 *  `chapters`/`pages` liegt hier und nicht im Job-Handler (Content-Store-Regel,
 *  Muster db/sources/citations.js#listSourceCitations).
 *  Nur aktive Figuren (`stale = 0`): eine ausgemusterte Figur behält ihre
 *  Lebensereignisse (updateFigurenEvents löscht sie nicht), steht aber nicht mehr
 *  im Text — in den Buch-Zeitstrahl gehören ihre Ereignisse nicht. */
function listFigureEventsForTimeline(bookId, userEmail) {
  return db.prepare(`
    SELECT f.fig_id, f.name AS fig_name, f.typ AS fig_typ,
           fe.datum, fe.datum_label,
           fe.datum_year, fe.datum_month, fe.datum_day,
           fe.datum_ende_year, fe.datum_ende_month, fe.datum_ende_day,
           fe.story_tag, fe.datum_unsicher, fe.subtyp,
           fe.ereignis, fe.typ AS evt_typ, fe.bedeutung,
           fe.chapter_id, fe.page_id,
           c.chapter_name AS kapitel, p.page_name AS seite
    FROM figure_events fe
    JOIN figures f ON f.id = fe.figure_id
    LEFT JOIN chapters c ON c.chapter_id = fe.chapter_id
    LEFT JOIN pages    p ON p.page_id    = fe.page_id
    WHERE f.book_id = ? AND f.user_email IS ? AND f.stale = 0
    ORDER BY
      COALESCE(fe.datum_year,  9999),
      COALESCE(fe.datum_month, 99),
      COALESCE(fe.datum_day,   99),
      COALESCE(fe.story_tag,   99999),
      f.sort_order
  `).all(bookId, userEmail);
}

/** Zeitstrahl-Events eines Buchs/Users für GET /figures/zeitstrahl. ORDER BY:
 *  strukturierte Datums-Felder zuerst (Year/Month/Day), Events ohne Jahr ans
 *  Ende („unbekannt"-Bucket via COALESCE-Sentinel 9999/99); sort_order nur als
 *  Tiebreaker bei Datums-Gleichstand. */
function listZeitstrahlEvents(bookId, userEmail) {
  return db.prepare(`
    SELECT id, datum, datum_label, datum_year, datum_month, datum_day,
           datum_ende_year, datum_ende_month, datum_ende_day,
           story_tag, datum_unsicher, ereignis, typ, subtyp, bedeutung,
           storyline_id, manually_edited, manual_fields, sort_order
    FROM zeitstrahl_events
    WHERE book_id = ? AND user_email = ?
    ORDER BY
      COALESCE(datum_year,  9999),
      COALESCE(datum_month, 99),
      COALESCE(datum_day,   99),
      COALESCE(story_tag,   99999),
      sort_order, id
  `).all(bookId, userEmail || '').map(r => ({ ...r, manual_fields: [...EVENT.fieldSet(r)] }));
}

/** Brücken der gegebenen Events mit Kapitel-/Seiten-/Figurennamen. Die
 *  Namens-JOINs auf chapters/pages liegen hier, nicht im Route-Handler
 *  (Content-Store-Regel). */
function listZeitstrahlEventRefs(eventIds) {
  if (!eventIds.length) return { chRows: [], pgRows: [], fgRows: [] };
  const { sql: idSql, values: idVals } = inClause(eventIds);
  const chRows = db.prepare(`
    SELECT zec.event_id, zec.chapter_id, c.chapter_name
    FROM zeitstrahl_event_chapters zec
    LEFT JOIN chapters c ON c.chapter_id = zec.chapter_id
    WHERE zec.event_id IN ${idSql}
    ORDER BY zec.event_id, zec.sort_order
  `).all(...idVals);
  const pgRows = db.prepare(`
    SELECT zep.event_id, zep.page_id, p.page_name
    FROM zeitstrahl_event_pages zep
    LEFT JOIN pages p ON p.page_id = zep.page_id
    WHERE zep.event_id IN ${idSql}
    ORDER BY zep.event_id, zep.sort_order
  `).all(...idVals);
  const fgRows = db.prepare(`
    SELECT zef.event_id, zef.figure_id AS fig_row_id, f.fig_id, COALESCE(f.name, zef.figur_name) AS name, f.kurzname, f.typ
    FROM zeitstrahl_event_figures zef
    LEFT JOIN figures f ON f.id = zef.figure_id
    WHERE zef.event_id IN ${idSql}
    ORDER BY zef.event_id, zef.sort_order
  `).all(...idVals);
  return { chRows, pgRows, fgRows };
}

/** Datierte Zeitstrahl-Events der gegebenen Abschnitte (Buch + User) → Map
 *  page_id → Events in erzählter Reihenfolge. Speist den Zeitvorschlag der
 *  Plot-Werkstatt (lib/plot-zeit-vorschlag.js); Events ohne Jahr und ohne
 *  Story-Tag fallen schon hier raus. */
function listDatedEventsForPages(bookId, userEmail, pageIds) {
  const out = new Map();
  if (!pageIds.length) return out;
  const { sql: idSql, values: idVals } = inClause(pageIds);
  const rows = db.prepare(`
    SELECT zep.page_id, ze.datum, ze.datum_label, ze.datum_year, ze.datum_month, ze.datum_day,
           ze.datum_ende_year, ze.datum_ende_month, ze.datum_ende_day, ze.story_tag,
           ze.datum_unsicher, ze.ereignis, ze.typ, ze.subtyp, ze.sort_order
    FROM zeitstrahl_event_pages zep
    JOIN zeitstrahl_events ze ON ze.id = zep.event_id
    WHERE ze.book_id = ? AND ze.user_email = ? AND zep.page_id IN ${idSql}
      AND (ze.datum_year IS NOT NULL OR ze.story_tag IS NOT NULL)
    ORDER BY zep.page_id, ze.sort_order, ze.id
  `).all(bookId, userEmail || '', ...idVals);
  for (const r of rows) {
    if (!out.has(r.page_id)) out.set(r.page_id, []);
    out.get(r.page_id).push(r);
  }
  return out;
}

module.exports = {
  listDatedEventsForPages,
  saveZeitstrahlEvents,
  listFigureEventsForTimeline,
  listZeitstrahlEvents,
  listZeitstrahlEventRefs,
};
