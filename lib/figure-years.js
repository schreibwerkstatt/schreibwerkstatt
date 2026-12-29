'use strict';
// Pro-Figur-Jahr und -Alter aus dem konsolidierten Zeitstrahl.
//
// EIGENES MODUL, weil zwei Konsumenten dieselbe Rechnung brauchen: die Figuren-
// Routen (`jahr_im_roman`/`alter_im_roman` am Katalog, Kontext-Leiste, Figur-
// Lookup) und die Alters-Analyse (routes/jobs/figur-alter.js), die den
// abgeleiteten Wert gegen die Angaben im Text stellt. Zwei Implementierungen
// derselben Rechnung wuerden genau dort auseinanderlaufen, wo der Vergleich
// stattfindet — und der Vergleich IST das Feature.

const { db } = require('../db/connection');
const { getBookSettings } = require('../db/book-settings');
const { escapeRegex } = require('./regex-escape.js');
const { steckbriefGeburtsjahr } = require('./datum-parse');
const { figureDeath } = require('./figure-death');

// Geburts-Event → Geburtsjahr je Figur. Ein Geburts-Event nennt jeden, der dabei
// ist: «Geburt von Manuel» verknüpft Mutter, Vater und Grossmutter mit. Wessen
// Geburt es ist, sagt die Verknüpfung nicht — wohl aber die Chronologie: wer vor
// dem Jahr schon ein datiertes Ereignis hat (auch die eigene Geburt), lebte da
// bereits. Bleiben danach mehrere Kandidaten, entscheidet der Name im Ereignis-
// text; bleibt es mehrdeutig, zählt das Event für niemanden. Ein falsches
// Geburtsjahr wiegt schwerer als keins: es macht die Mutter im Plot zum Kind.
// rows: [{ fid, y, m?, d?, subtyp, eid?, ereignis?, fname?, fkurz? }] — ohne `eid`
// (rohe figure_events, eine Zeile je Figur) ist jede Zeile ihr eigenes Event.
// Map fid → { y, m, d } (frühestes eigenes Geburts-Event).
function birthEventsFromRows(rows) {
  const earliest = new Map(); // fid → frühestes Jahr irgendeines Events
  for (const r of rows) {
    if (!earliest.has(r.fid) || r.y < earliest.get(r.fid)) earliest.set(r.fid, r.y);
  }
  const byEvent = new Map(); // eventKey → { y, ereignis, figs: [{ fid, names }] }
  rows.forEach((r, i) => {
    if (r.subtyp !== 'geburt') return;
    const key = r.eid != null ? 'e' + r.eid : 'r' + i;
    const ev = byEvent.get(key) || { y: r.y, m: r.m ?? null, d: r.d ?? null, ereignis: r.ereignis || '', figs: [] };
    ev.figs.push({ fid: r.fid, names: [r.fname, r.fkurz].filter(Boolean) });
    byEvent.set(key, ev);
  });
  const out = new Map();
  for (const { y, m, d, ereignis, figs } of byEvent.values()) {
    let candidates = figs.filter(f => !(earliest.get(f.fid) < y));
    if (candidates.length > 1) {
      candidates = candidates.filter(f => f.names.some(n => _namedIn(ereignis, n)));
    }
    if (candidates.length !== 1) continue;
    const fid = candidates[0].fid;
    if (!out.has(fid) || y < out.get(fid).y) out.set(fid, { y, m, d });
  }
  return out;
}

/** Map fid → Geburtsjahr (birthEventsFromRows ohne Monat/Tag). */
function birthYearsFromEvents(rows) {
  return new Map([...birthEventsFromRows(rows)].map(([fid, b]) => [fid, b.y]));
}

function _namedIn(text, name) {
  const esc = escapeRegex(String(name).trim());
  return !!esc && new RegExp(`(^|[^\\p{L}])${esc}($|[^\\p{L}])`, 'iu').test(text);
}

// Sicher datierte Ereignis-Zeilen je (Figur, Ereignis) des Buchs — Quelle für
// Jahr/Alter (computeFigureYears) und für die Geburts-Zuordnung (birthEventsForBook).
// `zeitstrahl_events.user_email` ist NOT NULL DEFAULT '' (Vergleich mit ''),
// `figures.user_email` ist nullable (Vergleich per `IS` mit null) — zwei Achsen,
// darum die zwei Formen unten.
function _datedFigureRows(bookId, userEmail) {
  // Kanonische Quelle ist der konsolidierte Zeitstrahl (zeitstrahl_events) — dieselbe
  // Menge, aus der die Ereignisse-Karte „Manuskript-Ende"/„Zeitspanne" ableitet, damit
  // das Jahr je Figur nie gegen den Header divergiert. Erst wenn für das Buch noch kein
  // Zeitstrahl konsolidiert wurde, Fallback auf die rohen, undeduplizierten figure_events.
  const hasZeitstrahl = !!db.prepare(
    'SELECT 1 FROM zeitstrahl_events WHERE book_id = ? AND user_email = ? LIMIT 1'
  ).get(bookId, userEmail || '');
  if (hasZeitstrahl) {
    const rows = db.prepare(`
      SELECT zef.figure_id AS fid, ze.datum_year AS y, ze.datum_ende_year AS ye,
             ze.datum_month AS m, ze.datum_day AS d,
             ze.subtyp AS subtyp, ze.ereignis AS ereignis, ze.sort_order AS so, ze.id AS eid,
             f.name AS fname, f.kurzname AS fkurz
      FROM zeitstrahl_event_figures zef
      JOIN zeitstrahl_events ze ON ze.id = zef.event_id
      LEFT JOIN figures f ON f.id = zef.figure_id
      WHERE ze.book_id = ? AND ze.user_email = ?
        AND ze.datum_unsicher = 0 AND ze.datum_year IS NOT NULL
        AND zef.figure_id IS NOT NULL
    `).all(bookId, userEmail || '');
    // Anker-Kapitel je Event (erstes nach sort_order) — ein Zeitstrahl-Event kann
    // mehrere Kapitel verlinken; für die Anker-Anzeige genügt ein repräsentatives.
    const kapByEvt = new Map();
    const kapRows = db.prepare(`
      SELECT zec.event_id AS eid, c.chapter_name AS kapitel
      FROM zeitstrahl_event_chapters zec
      JOIN zeitstrahl_events ze ON ze.id = zec.event_id
      LEFT JOIN chapters c ON c.chapter_id = zec.chapter_id
      WHERE ze.book_id = ? AND ze.user_email = ?
      ORDER BY zec.event_id, zec.sort_order
    `).all(bookId, userEmail || '');
    for (const r of kapRows) if (r.kapitel && !kapByEvt.has(r.eid)) kapByEvt.set(r.eid, r.kapitel);
    for (const r of rows) r.kapitel = kapByEvt.get(r.eid) || null;
    return rows;
  }
  return db.prepare(`
      SELECT fe.figure_id AS fid, fe.datum_year AS y, fe.datum_ende_year AS ye, fe.subtyp AS subtyp,
             fe.datum_month AS m, fe.datum_day AS d,
             fe.ereignis AS ereignis, fe.sort_order AS so, c.chapter_name AS kapitel,
             f.name AS fname, f.kurzname AS fkurz
      FROM figure_events fe
      JOIN figures f ON f.id = fe.figure_id
      LEFT JOIN chapters c ON c.chapter_id = fe.chapter_id
      WHERE f.book_id = ? AND f.user_email IS ?
        AND fe.datum_unsicher = 0 AND fe.datum_year IS NOT NULL
    `).all(bookId, userEmail || null);
}

/** Geburt je Figur aus den Geburts-Ereignissen des Buchs, nach der Eigentümer-Regel
 *  von birthEventsFromRows: Map figures.id → { y, m, d }. Unabhängig von
 *  `zeitlinie_real` — ein datiertes Geburts-Ereignis gilt auch ohne Kalender-Zeitlinie. */
function birthEventsForBook(bookId, userEmail) {
  return birthEventsFromRows(_datedFigureRows(bookId, userEmail));
}

// Pro-Figur-Jahr ("in welchem Jahr steckt die Figur") + Alter. Nur bei Romanen
// mit "echter Zeitlinie" (book_settings.zeitlinie_real). Speist sich aus derselben
// kanonischen Quelle wie _computeChronology (zeitstrahl_events), damit Figuren-Jahr
// und der "Manuskript-Ende"/"Zeitspanne"-Header nie divergieren. Map<figures.id, {…}>:
//   jahr_im_roman  → spätestes sicher datiertes Jahr der Figur (inkl. Spannen-
//                    Ende). Fehlt der Figur jede Datierung — oder liegt ihr
//                    jüngstes Ereignis nicht nach dem Geburtsjahr —: Fallback
//                    auf das späteste Jahr im ganzen Buch (= "aktuelles Roman-Jahr").
//                    Ein Todesjahr aus dem Steckbrief deckelt es: an eine Tote
//                    erinnert sich das Buch weiter, älter wird sie nicht.
//   geburtsjahr    → aus dem kuratierten geburtstag-Feld, sonst aus einem
//                    Geburts-Event (subtyp='geburt'), das dieser Figur gehört
//                    (birthYearsFromEvents).
//   geburtsjahr_quelle → 'kuratiert' (Steckbrief, steckbriefGeburtsjahr) |
//                    'zeitstrahl' (Geburts-Event) | null (kein Geburtsjahr).
//   alter_im_roman → jahr_im_roman − geburtsjahr (nur wenn beides bekannt und ≥ 0).
//   anchor_ereignis/anchor_kapitel → das datierte Ereignis, das den aktuellen
//                    Stand setzt (= jüngstes datiertes Ereignis der Figur). Das
//                    "weil …": woran die Figur gerade steht, zum Weiterschreiben.
//                    null, wenn die Figur kein eigenes datiertes Ereignis hat
//                    (Jahr stammt dann aus dem Buch-Fallback).
// null, wenn die Zeitlinie ausgeschaltet ist.
function computeFigureYears(bookId, userEmail) {
  const { zeitlinie_real } = getBookSettings(bookId, userEmail);
  if (!zeitlinie_real) return null;
  const rows = _datedFigureRows(bookId, userEmail);
  const figRows = db.prepare(
    'SELECT id, geburtstag, verstorben, todestag FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookId, userEmail || null);

  const latest = new Map();    // fid → { year, ereignis, kapitel, so } (jüngstes Ereignis)
  const birthEvt = birthYearsFromEvents(rows);
  let bookMax = -Infinity;
  for (const r of rows) {
    const hi = Math.max(r.y, r.ye != null ? r.ye : r.y);
    const cur = latest.get(r.fid);
    // Höchstes Jahr gewinnt; bei Gleichstand die spätere Manuskript-Reihenfolge.
    if (!cur || hi > cur.year || (hi === cur.year && (r.so ?? 0) >= (cur.so ?? 0))) {
      latest.set(r.fid, { year: hi, ereignis: r.ereignis || '', kapitel: r.kapitel || null, so: r.so ?? 0 });
    }
    if (hi > bookMax) bookMax = hi;
  }

  const out = new Map();
  for (const fr of figRows) {
    const steckbrief = steckbriefGeburtsjahr(fr.geburtstag);
    const geburtsjahr = steckbrief ?? (birthEvt.has(fr.id) ? birthEvt.get(fr.id) : null);
    // Herkunft mit derselben Wortwahl wie figure_ages.geburtsjahr_quelle
    // (lib/figure-age/consolidate.js): die Alters-Tabelle leitet daraus ohne Lauf
    // Plakette und Sicherheit ab, statt den Steckbrief selbst zu parsen.
    const geburtsjahrQuelle = steckbrief != null ? 'kuratiert' : (geburtsjahr != null ? 'zeitstrahl' : null);
    // Ein Ereignis im Geburtsjahr (oder davor) datiert nicht, wo die Figur im Buch
    // steht: die eigene Geburt — oft nur aus „Jahrgang 1960" — gäbe sonst Alter 0.
    // Die Figur gilt dann als undatiert und fällt aufs Buchende zurück.
    const own = latest.get(fr.id) || null;
    let lat = own && geburtsjahr != null && own.year <= geburtsjahr ? null : own;
    let jahr = lat ? lat.year : (Number.isFinite(bookMax) ? bookMax : null);
    const todesjahr = figureDeath(fr)?.y ?? null;
    if (jahr != null && todesjahr != null && jahr > todesjahr && !(geburtsjahr > todesjahr)) {
      jahr = todesjahr;
      lat = null; // das spätere Ereignis datiert nicht den Stand der Figur
    }
    if (jahr == null && geburtsjahr == null) continue;
    const alter = (jahr != null && geburtsjahr != null && jahr >= geburtsjahr) ? jahr - geburtsjahr : null;
    out.set(fr.id, {
      jahr_im_roman: jahr,
      geburtsjahr,
      geburtsjahr_quelle: geburtsjahrQuelle,
      alter_im_roman: alter,
      anchor_ereignis: lat ? lat.ereignis : null,
      anchor_kapitel:  lat ? lat.kapitel  : null,
    });
  }
  return out;
}
// Jahres-Spanne des ganzen Buchs (Bezugsrahmen fuer ein aus dem Geburtsjahr
// gerechnetes Alter). Gleiche kanonische Quelle und gleiche Vorrangregel wie
// computeFigureYears: der konsolidierte Zeitstrahl, ersatzweise die rohen
// figure_events. null, wenn es keine sicher datierten Ereignisse gibt.
function bookYearSpan(bookId, userEmail) {
  const hasZeitstrahl = !!db.prepare(
    'SELECT 1 FROM zeitstrahl_events WHERE book_id = ? AND user_email = ? LIMIT 1'
  ).get(bookId, userEmail || '');
  const row = hasZeitstrahl
    ? db.prepare(`
        SELECT MIN(datum_year) AS lo, MAX(COALESCE(datum_ende_year, datum_year)) AS hi
        FROM zeitstrahl_events
        WHERE book_id = ? AND user_email = ? AND datum_unsicher = 0 AND datum_year IS NOT NULL
      `).get(bookId, userEmail || '')
    : db.prepare(`
        SELECT MIN(fe.datum_year) AS lo, MAX(COALESCE(fe.datum_ende_year, fe.datum_year)) AS hi
        FROM figure_events fe
        JOIN figures f ON f.id = fe.figure_id
        WHERE f.book_id = ? AND f.user_email IS ? AND fe.datum_unsicher = 0 AND fe.datum_year IS NOT NULL
      `).get(bookId, userEmail || null);
  if (!row || row.lo == null) return null;
  return { minYear: row.lo, maxYear: row.hi ?? row.lo };
}

/** Geburtsjahr je Figur (figures.id → Jahr), unabhängig von `zeitlinie_real`:
 *  Steckbrief vor Geburts-Ereignis — dieselbe Vorrangregel wie computeFigureYears.
 *  Speist die Altersangaben im Zeitstrahl («mit 13» → Jahr, lib/zeitstrahl-read.js). */
function birthYearsForBook(bookId, userEmail) {
  const fromEvents = birthEventsForBook(bookId, userEmail);
  const out = new Map();
  const figRows = db.prepare(
    'SELECT id, geburtstag FROM figures WHERE book_id = ? AND user_email IS ?'
  ).all(bookId, userEmail || null);
  for (const fr of figRows) {
    const y = steckbriefGeburtsjahr(fr.geburtstag) ?? fromEvents.get(fr.id)?.y ?? null;
    if (Number.isInteger(y)) out.set(fr.id, y);
  }
  return out;
}

module.exports = { computeFigureYears, bookYearSpan, birthYearsFromEvents, birthEventsFromRows, birthEventsForBook, birthYearsForBook };
