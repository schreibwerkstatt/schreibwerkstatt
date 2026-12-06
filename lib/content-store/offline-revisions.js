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
const { cleanPageHtml } = require('../html-clean');
const { clientTimestamp } = require('../client-time');
const logger = require('../../logger');

// So viele Zwischenstände nimmt ein Aufruf: 12 h Offline-Schreiben à 15 min.
const OFFLINE_REVISIONS_MAX = 48;
const HTML_MAX = 5 * 1024 * 1024;

// `items`: [{ html, at }]. `page`: der geladene Abschnitt (book_id). Ungültige
// Einträge (Zeit ausserhalb des Fensters, leer, zu gross, nicht bereinigbar)
// fallen still; Ergebnis zählt eingefügt/übersprungen.
function addOfflineRevisions(page, items, { userEmail = null, client = null, now = Date.now() } = {}) {
  const list = Array.isArray(items) ? items.slice(0, OFFLINE_REVISIONS_MAX) : [];
  let inserted = 0;
  let skipped = 0;
  for (const it of list) {
    const at = clientTimestamp(it?.at, now);
    const html = typeof it?.html === 'string' ? it.html : '';
    if (!at || !html.trim() || html.length > HTML_MAX) { skipped++; continue; }
    let clean;
    try { clean = cleanPageHtml(html); } catch { skipped++; continue; }
    try {
      const id = pageRevisions.insertOffline({ pageId: page.id, bookId: page.book_id, bodyHtml: clean, userEmail, client, createdAt: at });
      if (id) inserted++; else skipped++;
    } catch (e) {
      skipped++;
      logger.warn(`Offline-Revision nicht gespeichert (page=${page.id}, at=${at}): ${e.message}`);
    }
  }
  if (inserted) logger.info(`Offline-Zwischenstände nachgereicht: Abschnitt ${page.id}, ${inserted} neu, ${skipped} übersprungen.`);
  return { inserted, skipped };
}

module.exports = { addOfflineRevisions, OFFLINE_REVISIONS_MAX };
