'use strict';
// Delta-Lauf der Komplettanalyse: Schreibpfad je Abschnitt (Szenen, Ereignisse, Textstand)
// und die Transaktion um alles. Figuren, Schauplätze, Songs, Fakten: ./komplett-delta-katalog.js.
//
// Nicht über den Reconcile des Volllaufs: der liest die Liste eines Laufs als das ganze Buch
// und mustert aus, was fehlt. Hier fehlt fast alles — geschrieben werden nur genannte Zeilen.
// Jede Änderung prüft Buch, User und `manually_edited` nochmals in der WHERE-Klausel: zwischen
// Lesen und Speichern liegt ein KI-Call, in dem der Autor weiterarbeitet.
const { db } = require('./connection');
require('./migrations');
const { requireUserEmail, normText } = require('./write-helpers');
const { inClause } = require('../lib/validate');
const { invalidateConsolidation, savePageStates } = require('./komplett-page-state');
const { insertScene, updateScene, linkSceneFigure, linkSceneLocation, clearSceneFigures, clearSceneLocations } = require('./scenes-write');
const { EVENT_COLS, eventCols, insertFigureEvent } = require('./figures/events');
const { listDeltaSongs, addSongMentions } = require('./komplett-delta-songs');
const { saveDeltaKatalog, addDeltaRelations, changeDeltaRelations, addDeltaSongs, saveDeltaFacts, detachFacts, touchAppearances } = require('./komplett-delta-katalog');

function _pageMeta(bookId, pageIds) {
  if (!pageIds.length) return new Map();
  const c = inClause(pageIds);
  return new Map(db.prepare(`SELECT p.page_id, p.page_name, p.chapter_id, c.chapter_name FROM pages p
      LEFT JOIN chapters c ON c.chapter_id = p.chapter_id
     WHERE p.book_id = ? AND p.page_id IN ${c.sql}`).all(bookId, ...c.values).map(r => [r.page_id, r]));
}

/** Reihenfolge der aktiven Szenen mit eingereihten neuen/verschobenen. Rein.
 *  `order`: [{ id, page_id }] · `inserts`: [{ id, pageId, nach }] · `pagePos`: Map page_id →
 *  Leseposition. Ohne `nach`: vor die erste Szene ihres Abschnitts, sonst hinter die letzte
 *  eines früheren. Mehrere gleiche Anker behalten die Reihenfolge der Antwort. */
function placeScenes(order, inserts, pagePos) {
  const list = order.slice();
  const lastFor = new Map();
  for (const ins of inserts) {
    const anchor = `${ins.nach ?? ''}|${ins.nach == null ? ins.pageId : ''}`;
    let at = lastFor.has(anchor) ? list.findIndex(s => s.id === lastFor.get(anchor)) + 1 : 0;
    if (!at && ins.nach != null) at = list.findIndex(s => s.id === ins.nach) + 1;
    if (!at) {
      at = list.findIndex(s => s.page_id === ins.pageId);
      if (at < 0) {
        const pos = pagePos.get(ins.pageId) ?? Infinity;
        at = list.reduce((m, s, i) => ((pagePos.get(s.page_id) ?? Infinity) < pos ? i + 1 : m), 0);
      }
    }
    list.splice(at, 0, { id: ins.id, page_id: ins.pageId });
    lastFor.set(anchor, ins.id);
  }
  return list;
}

function _retireScenes(bookId, email, ids) {
  if (!ids.length) return 0;
  const c = inClause(ids);
  // Ausmustern statt löschen, wie im Volllauf: Recherche und Motive hängen an der id.
  return db.prepare(`UPDATE figure_scenes SET stale = 1 WHERE book_id = ? AND user_email = ? AND stale = 0 AND id IN ${c.sql}`)
    .run(bookId, email, ...c.values).changes;
}

function _deleteEvents(bookId, email, ids) {
  if (!ids.length) return 0;
  const c = inClause(ids);
  return db.prepare(`DELETE FROM figure_events WHERE manually_edited = 0 AND id IN ${c.sql}
      AND figure_id IN (SELECT id FROM figures WHERE book_id = ? AND user_email = ? AND stale = 0)`)
    .run(...c.values, bookId, email).changes;
}

function _saveScenes(bookId, email, ops, { pages, maps, pagePos, erzaehlerId, touched }) {
  const cur = db.prepare('SELECT page_id, stale, wertung, kommentar, sort_order FROM figure_scenes WHERE id = ? AND book_id = ? AND user_email = ?');
  // Was die Antwort nicht nennt, behält die Zeile; der Volllauf ersetzt dagegen alles.
  const ersetze = (id, s, page) => {
    const alt = cur.get(id, bookId, email);
    updateScene(id, { titel: s.titel, wertung: s.wertung ?? alt.wertung, kommentar: s.kommentar ?? alt.kommentar,
      chapterId: page.chapter_id, pageId: s.pageId, sort_order: alt.sort_order });
  };
  // Eine Szene, die nur ihr Kapitel kennt, zählt zu jedem Abschnitt darin und bekommt ihn hier.
  const onPage = db.prepare(`SELECT id, titel, stale FROM figure_scenes WHERE book_id = ? AND user_email = ?
      AND (page_id = ? OR (page_id IS NULL AND chapter_id = ?)) ORDER BY stale, sort_order, id`);
  const setPage = db.prepare('UPDATE figure_scenes SET page_id = ? WHERE id = ? AND page_id IS NULL');
  const writeBridges = (id, s) => {
    // `offen`: eine Kennung war unbekannt oder die Antwort nennt gar keine Liste. Dann nur ergänzen.
    if (!s.figuren.offen) clearSceneFigures(id);
    if (!s.orte.offen) clearSceneLocations(id);
    for (const f of [...s.figuren.refs.map(maps.fig), erzaehlerId]) if (f != null) linkSceneFigure(id, f);
    for (const o of s.orte.refs.map(maps.ort)) if (o != null) linkSceneLocation(id, o);
    touched.szenen.add(id);
  };

  const order = db.prepare(`SELECT id, page_id FROM figure_scenes WHERE book_id = ? AND user_email = ? AND stale = 0
      ORDER BY sort_order, id`).all(bookId, email);
  const inserts = [], moved = new Set(), angelegt = new Set();
  const ergaenze = db.prepare(`UPDATE figure_scenes SET wertung = COALESCE(wertung, @wertung),
      kommentar = CASE WHEN length(COALESCE(@kommentar, '')) > length(COALESCE(kommentar, '')) THEN @kommentar ELSE kommentar END WHERE id = @id`);
  let geaendert = 0, neu = 0, zusammengelegt = 0;
  for (const s of ops.geaendert.szenen) {
    const page = pages.get(s.pageId), prev = cur.get(s.id, bookId, email);
    if (!page || !prev) continue;
    ersetze(s.id, s, page);
    writeBridges(s.id, s);
    if (prev.page_id !== s.pageId) { moved.add(s.id); inserts.push({ id: s.id, pageId: s.pageId, nach: null }); }
    geaendert++;
  }
  for (const s of ops.neu.szenen) {
    const page = pages.get(s.pageId);
    if (!page) continue;
    const same = onPage.all(bookId, email, s.pageId, page.chapter_id).find(x => normText(x.titel) === normText(s.titel));
    // Die Szene gibt es schon: laut Dubletten-Urteil oder mit gleichem Titel im Abschnitt.
    // Beteiligte und Orte nur ergänzen; zwei gleiche dieser Antwort werden eine, der längere
    // Kommentar gewinnt (wie im Volllauf: lib/entity-match/within-run.js).
    const da = s.gleich != null && cur.get(s.gleich, bookId, email)?.stale === 0 ? s.gleich : same && !same.stale ? same.id : null;
    if (da != null) {
      setPage.run(s.pageId, da);
      writeBridges(da, { figuren: { ...s.figuren, offen: true }, orte: { ...s.orte, offen: true } });
      if (angelegt.has(da)) ergaenze.run({ id: da, wertung: s.wertung, kommentar: s.kommentar });
      zusammengelegt++;
      continue;
    }
    let id = same?.id;
    // Eine ausgemusterte Szene gleichen Titels kehrt zurück statt doppelt zu entstehen.
    if (id != null) ersetze(id, s, page);
    else id = insertScene(bookId, email, { ...s, chapterId: page.chapter_id, sort_order: 0 });
    writeBridges(id, s);
    angelegt.add(id);
    inserts.push({ id, pageId: s.pageId, nach: s.nach });
    neu++;
  }
  if (inserts.length) {
    const setSort = db.prepare('UPDATE figure_scenes SET sort_order = ? WHERE id = ? AND sort_order IS NOT ?');
    placeScenes(order.filter(s => !moved.has(s.id)), inserts, pagePos).forEach((s, i) => setSort.run(i, s.id, i));
  }
  return { geaendert, neu, zusammengelegt };
}

function _saveEvents(bookId, email, ops, { pages, maps, touched }) {
  const naechste = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 FROM figure_events WHERE figure_id = ?').pluck();
  const anlegen = (fid, cols, bedeutung) => insertFigureEvent(fid, cols, bedeutung, naechste.get(fid));
  const upd = db.prepare(`UPDATE figure_events SET ${EVENT_COLS.map(c => `${c} = @${c}`).join(', ')},
      bedeutung = COALESCE(@bedeutung, bedeutung) WHERE id = @id AND manually_edited = 0`);
  const samePage = db.prepare('SELECT ereignis FROM figure_events WHERE figure_id = ? AND (page_id = ? OR (page_id IS NULL AND chapter_id = ?))');
  const has = (fid, pageId, text) => samePage.all(fid, pageId, pages.get(pageId).chapter_id).some(r => normText(r.ereignis) === normText(text));
  const insert = (e, ref, cols) => {
    const fid = maps.fig(ref);
    if (fid == null || has(fid, e.pageId, e.ev.ereignis)) return 0;
    touched.figuren.add(fid);
    anlegen(fid, cols, e.bedeutung.get(ref));
    return 1;
  };
  let geaendert = 0, neu = 0;
  for (const e of ops.geaendert.ereignisse) {
    const page = pages.get(e.pageId);
    if (!page) continue;
    const c = inClause(e.ids);
    const rows = db.prepare(`SELECT e.id, e.figure_id FROM figure_events e JOIN figures f ON f.id = e.figure_id
        WHERE f.book_id = ? AND f.user_email = ? AND e.manually_edited = 0 AND e.id IN ${c.sql}`).all(bookId, email, ...c.values);
    // Inzwischen gelöscht oder gepflegt: nichts neu anlegen, der Autor hat entschieden.
    if (rows.length !== e.ids.length) continue;
    const cols = eventCols(e.ev, page.chapter_id, page.page_id), kept = new Set();
    for (const ref of e.figuren) {
      const row = rows.find(r => r.figure_id === maps.fig(ref));
      if (row) { upd.run({ ...cols, id: row.id, bedeutung: e.bedeutung.get(ref) || null }); kept.add(row.id); touched.figuren.add(row.figure_id); } else insert(e, ref, cols);
    }
    // `offen`: eine Figur der Antwort liess sich nicht auflösen — dann keine Zeile streichen.
    const rest = rows.filter(r => !kept.has(r.id));
    if (e.offen) for (const r of rest) upd.run({ ...cols, id: r.id, bedeutung: null });
    else _deleteEvents(bookId, email, rest.map(r => r.id));
    geaendert++;
  }
  const gruppe = db.prepare(`SELECT e.* FROM figure_events e JOIN figures f ON f.id = e.figure_id
      WHERE e.id = ? AND f.book_id = ? AND f.user_email = ?`);
  for (const e of ops.neu.ereignisse) {
    const page = pages.get(e.pageId);
    if (!page) continue;
    const da = (e.gleich || []).map(id => gruppe.get(id, bookId, email)).filter(Boolean);
    if (da.length) {
      // Laut Dubletten-Urteil ein bekanntes Ereignis: nur fehlende Figuren, mit Wortlaut,
      // Datum und Abschnitt des Bestands — so bleibt es eine Gruppe.
      const cols = Object.fromEntries(EVENT_COLS.map(c => [c, da[0][c]]));
      const dabei = new Set(da.map(r => r.figure_id));
      for (const ref of e.figuren) {
        const fid = maps.fig(ref);
        if (fid == null || dabei.has(fid)) continue;
        dabei.add(fid);
        touched.figuren.add(fid);
        anlegen(fid, cols, e.bedeutung.get(ref));
      }
      continue;
    }
    const cols = eventCols(e.ev, page.chapter_id, page.page_id);
    if (e.figuren.reduce((n, ref) => n + insert(e, ref, cols), 0)) neu++;
  }
  return { geaendert, neu };
}

/**
 * Speichert einen Block. Eine Transaktion: Katalog und Textstand rücken zusammen vor oder
 * gar nicht — ein Abbruch lässt die Abschnitte als geändert stehen.
 * @param {object} ops  routes/jobs/komplett/delta-answer.js#resolveDeltaAnswer
 * @param {Array<{pageId, hash}>} p.stand  gelesener Text der Abschnitte des Blocks
 * @param {Map} p.pagePos  page_id → Leseposition
 * @param {Map} p.factMatches  world-facts-match.js#matchFactAnchors
 */
function saveDeltaToDb(bookId, userEmail, ops, { stand, pagePos, idMaps, erzaehlerId = null, factMatches = null }) {
  const email = requireUserEmail(userEmail, 'saveDeltaToDb');
  const bid = parseInt(bookId);
  return db.transaction(() => {
    const pages = _pageMeta(bid, stand.map(s => s.pageId));
    const touched = { figuren: new Set(), orte: new Set(), szenen: new Set(), songs: new Set() };
    const stats = {};
    const ctx = { pages, pagePos, idMaps, erzaehlerId, touched, factMatches };
    // Figuren und Schauplätze zuerst: alles Weitere verweist auf sie.
    const kat = saveDeltaKatalog(bid, email, ops, ctx);
    ctx.maps = kat.maps;
    stats.figuren = kat.figuren; stats.orte = kat.orte;
    const wegSzenen = _retireScenes(bid, email, ops.weg.szenen);
    ops.weg.szenen.forEach(id => touched.szenen.add(id));
    const wegEreignisse = _deleteEvents(bid, email, ops.weg.ereignisse);
    stats.szenen = { ..._saveScenes(bid, email, ops, ctx), weg: wegSzenen };
    stats.ereignisse = { ..._saveEvents(bid, email, ops, ctx), weg: wegEreignisse };
    stats.fakten = saveDeltaFacts(bid, email, ops, ctx);
    const bekannt = listDeltaSongs(bid, email);
    stats.songs = addDeltaSongs(bid, email, ops.neu.songs, ctx);
    const erwaehnt = addSongMentions(bid, email, ops, bekannt, ctx);
    stats.songs.geaendert = erwaehnt.geaendert;
    const bzAlt = changeDeltaRelations(bid, email, ops.geaendert.beziehungen, ctx);
    const bzNeu = addDeltaRelations(bid, email, ops.neu.beziehungen, ctx);
    stats.beziehungen = { neu: bzNeu.neu, geaendert: bzAlt.geaendert };
    touchAppearances(bid, email, touched);
    savePageStates(email, { clean: stand });
    // Der Marker behauptet «der Katalog entspricht der letzten Extraktion» — das stimmt nicht mehr.
    invalidateConsolidation(bid, email);
    return { stats, touched, songsGesehen: erwaehnt.gesehen, bzAbgelehnt: [...bzAlt.abgelehnt, ...bzNeu.abgelehnt] };
  })();
}

/** Abschnitte, die der Lauf nicht mehr liest (geleert, Kapitel ausgeschlossen): ihre
 *  Einträge fallen weg, wie sie es im Volllauf täten. Gepflegtes bleibt. */
function retireDeltaPages(bookId, userEmail, pageIds) {
  const email = requireUserEmail(userEmail, 'retireDeltaPages');
  const bid = parseInt(bookId);
  if (!pageIds.length) return { szenen: [], ereignisse: 0, fakten: 0 };
  const c = inClause(pageIds);
  const ids = (sql) => db.prepare(sql).all(bid, email, ...c.values).map(r => r.id);
  return db.transaction(() => {
    const szenen = ids(`SELECT id FROM figure_scenes WHERE book_id = ? AND user_email = ? AND stale = 0 AND page_id IN ${c.sql}`);
    _retireScenes(bid, email, szenen);
    const ereignisse = _deleteEvents(bid, email, ids(`SELECT e.id FROM figure_events e JOIN figures f ON f.id = e.figure_id
        WHERE f.book_id = ? AND f.user_email = ? AND e.page_id IN ${c.sql}`));
    const fakten = detachFacts(bid, email, ids(`SELECT id FROM world_facts WHERE book_id = ? AND user_email = ?
        AND id IN (SELECT fact_id FROM world_fact_pages WHERE page_id IN ${c.sql})`), pageIds);
    db.prepare(`DELETE FROM komplett_page_state WHERE user_email = ? AND page_id IN ${c.sql}`).run(email, ...c.values);
    invalidateConsolidation(bid, email);
    return { szenen, ereignisse, fakten };
  })();
}

module.exports = { saveDeltaToDb, retireDeltaPages, placeScenes };
