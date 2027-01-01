'use strict';

// Ideen in der Buch-Migration (.swbook, Analyse-Block): `ideen` samt Herkunft
// (`idea_sources`, Block `ideaSources`). Ausgelagert aus
// db/book-migration-data.js (Facade), das sie im Analyse-Block sammelt und nach
// Continuity einspielt.
//
// Eine Idee haengt an einem Abschnitt, einem Kapitel oder ohne Anker am Buch —
// eine gesetzte Referenz muss remappt werden koennen, sonst faellt die Zeile weg.
//
// `idea_links` reist NICHT mit: die Bruecke zeigt auf Recherche-Fundstuecke,
// Plot-Beats und Motive; die Fundstuecke stehen nur im optionalen
// Recherche-Block, Beats und Motive gar nicht im Bundle. Eine mitgenommene
// Kante haette auf der Zielinstanz kein Gegenueber — sie waere entweder ein
// Fremdschluss-Fehler oder, schlimmer, ein Treffer auf eine gleich nummerierte
// fremde Zeile.
//
// Alt-Bundles (vor dem Stufen-Modell) tragen `erledigt`/`erledigt_at` statt
// `status`/`status_at` — beide Formen werden gelesen, geschrieben wird nur die
// aktuelle. Unbekannter Status → `offen`.
//
// Herkunft reist mit Art und Zeitpunkt, bei einer zusammengefuehrten Idee jeder
// Eintrag; eine unbekannte Art faellt weg (lib/ideen-status.js#normalizeIdeeSource),
// die Idee kommt trotzdem an. Der Befund-Schluessel `ref` reist nicht: er zeigt
// auf IDs der Quellinstanz und sperrte dort sonst einen fremden Befund.
//
// Die Fälligkeit (`due_date`) reist mit; ein kaputter Tag kommt als «ohne
// Termin» an, statt die Idee am CHECK scheitern zu lassen. Ebenso die Textstelle
// (`passage_*`): Block-IDs reisen mit dem Abschnittstext, eine unbrauchbare faellt weg.

const { db } = require('../connection');
const { normalizeIdeeStatus, normalizeIdeeSource } = require('../../lib/ideen-status');
const { isValidIsoDay } = require('../../lib/iso-day');
const { normalizeIdeePassage } = require('../../lib/idee-passage');
const { parseRank } = require('../../lib/restore-fields');

function _now() { return new Date().toISOString(); }

const IDEEN_QUERIES = {
  ideen:       'SELECT * FROM ideen WHERE book_id = ? AND user_email IS ?',
  ideaSources: 'SELECT s.idea_id, s.kind, s.created_at FROM idea_sources s JOIN ideen i ON i.id = s.idea_id WHERE i.book_id = ? AND i.user_email IS ? ORDER BY s.id',
};

function restoreIdeen(arr, { bookId, email, pageOf, chapterOf }) {
  const insIdee = db.prepare(`INSERT INTO ideen
    (book_id,page_id,chapter_id,user_email,content,status,status_at,due_date,sort_order,created_at,anchored_at,updated_at,passage_quote,passage_bid,passage_start)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const ideeMap = new Map();
  for (const r of arr('ideen')) {
    let pid = null; let cid = null;
    if (r.page_id != null) { pid = pageOf(r.page_id); if (!pid) continue; }
    else if (r.chapter_id != null) { cid = chapterOf(r.chapter_id); if (!cid) continue; }
    const status = normalizeIdeeStatus(r.status ?? (r.erledigt ? 'erledigt' : 'offen'));
    const passage = pid ? normalizeIdeePassage({ quote: r.passage_quote, bid: r.passage_bid, start: r.passage_start }) : null;
    const res = insIdee.run(bookId, pid, cid, email, r.content, status, r.status_at ?? r.erledigt_at ?? null,
      isValidIsoDay(r.due_date) ? r.due_date : null, parseRank(r.sort_order) ?? 0,
      r.created_at || _now(), r.anchored_at || r.created_at || _now(), r.updated_at || _now(),
      passage?.quote ?? null, passage?.bid ?? null, passage?.start ?? null);
    ideeMap.set(r.id, res.lastInsertRowid);
  }
  const insSource = db.prepare('INSERT INTO idea_sources (idea_id,kind,ref,created_at) VALUES (?,?,NULL,?)');
  for (const r of arr('ideaSources')) {
    const iid = ideeMap.get(r.idea_id);
    if (iid && normalizeIdeeSource({ kind: r.kind }).value) insSource.run(iid, r.kind, r.created_at || _now());
  }
}

module.exports = { IDEEN_QUERIES, restoreIdeen };
