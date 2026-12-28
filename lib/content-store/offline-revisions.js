'use strict';
// Offline-Zwischenstände eines Abschnitts als Revisionen (docs/revisionen.md →
// «Offline-Zwischenstände»). Der Notebook-Editor sichert bei einer langen
// Offline-Schreibsitzung alle 15 min einen Stand lokal
// (public/js/repo/offline-revisions.js) und reicht sie beim Wiederverbinden
// nach — rückdatiert auf ihren Entstehungszeitpunkt, Quelle 'offline'.
// **Why:** sonst kommt eine Sitzung von Stunden als EINE Revision an, und kein
// Zwischenstand lässt sich wiederherstellen.
//
// Nur Revisionen, nie der Abschnitt selbst: der aktuelle Stand läuft weiter über
// den normalen Save (savePage). Teil der Facade (index.js re-exportiert).

const pageRevisions = require('../../db/page-revisions');
const { cleanFragment } = require('../clean-page-body');
const { clientTimestamp } = require('../client-time');
const logger = require('../../logger');

// So viele Zwischenstände nimmt ein Aufruf: 12 h Offline-Schreiben à 15 min.
const OFFLINE_REVISIONS_MAX = 48;
const HTML_MAX = 5 * 1024 * 1024;

// `items`: [{ html, at }]. `page`: der geladene Abschnitt (book_id, html).
// Ungültige Einträge (Zeit ausserhalb des Fensters, leer, zu gross, nicht
// bereinigbar) fallen still; Ergebnis zählt eingefügt/übersprungen.
//
// Zeitpunkt nie nach «jetzt»: `clientTimestamp` lässt Uhren-Rauschen von ein
// paar Sekunden in die Zukunft durch, ein Zwischenstand sortierte sonst hinter
// den Save beim Wiederverbinden.
//
// Nachzug: ist danach die jüngste Revision nicht mehr der gespeicherte Stand
// (die Zwischenstände sind jünger als der letzte Save — der Offline-Text kam
// nie im Abschnitt an, etwa nach einem Konflikt mit «Server-Stand behalten»),
// legt der Server den gespeicherten Stand als jüngste Revision an (Summary
// `after offline`, ohne Autor). Die Zwischenstände bleiben als Geschichte und
// sind wiederherstellbar; die jüngste Revision ist wieder, was im Abschnitt
// steht — darauf bauen Dedup und «Stand davor».
async function addOfflineRevisions(page, items, { userEmail = null, client = null, now = Date.now() } = {}) {
  const list = Array.isArray(items) ? items.slice(0, OFFLINE_REVISIONS_MAX) : [];
  let inserted = 0;
  let skipped = 0;
  for (const it of list) {
    const t = clientTimestamp(it?.at, now);
    const at = t && Date.parse(t) > now ? new Date(now).toISOString() : t;
    const html = typeof it?.html === 'string' ? it.html : '';
    if (!at || !html.trim() || html.length > HTML_MAX) { skipped++; continue; }
    let clean;
    try { clean = await cleanFragment(html); } catch { skipped++; continue; }
    try {
      const id = pageRevisions.insertOffline({ pageId: page.id, bookId: page.book_id, bodyHtml: clean, userEmail, client, createdAt: at });
      if (id) inserted++; else skipped++;
    } catch (e) {
      skipped++;
      logger.warn(`Offline-Revision nicht gespeichert (page=${page.id}, at=${at}): ${e.message}`);
    }
  }
  if (inserted) {
    logger.info(`Offline-Zwischenstände nachgereicht: Abschnitt ${page.id}, ${inserted} neu, ${skipped} übersprungen.`);
    _anchorCurrent(page);
  }
  return { inserted, skipped };
}

// Gespeicherten Stand als jüngste Revision nachziehen; `insert` dedupliziert
// gegen die jüngste, schreibt also nur, wenn ein Zwischenstand sie verdrängt hat.
function _anchorCurrent(page) {
  if (typeof page.html !== 'string') return;
  try {
    const id = pageRevisions.insert({ pageId: page.id, bookId: page.book_id, bodyHtml: page.html, source: 'main', summary: 'after offline' });
    if (id) logger.info(`Offline-Zwischenstände jünger als der gespeicherte Stand: Abschnitt ${page.id}, Stand als Revision #${id} nachgezogen.`);
  } catch (e) {
    logger.warn(`Nachzug nach Offline-Zwischenständen fehlgeschlagen (page=${page.id}): ${e.message}`);
  }
}

module.exports = { addOfflineRevisions, OFFLINE_REVISIONS_MAX };
