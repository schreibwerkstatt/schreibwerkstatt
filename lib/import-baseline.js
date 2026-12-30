'use strict';
// Vortags-Baseline nach einem Import. EINE Stelle fuer alle Wege, die ein Buch
// in einem Zug befuellen (Ordner-, Manuskript-, .swbook-, WordPress- und
// HubSpot-Import): ohne Snapshot vor heute zaehlte der ganze Import im
// Heute-Ring (public/js/today-ring.js) und in „Meine Statistik" als heute
// geschrieben.

// Buch-Stats syncen und — fehlt der Vortag — den heutigen Snapshot als
// Vortags-Baseline kopieren.
// Den Zuwachs des Imports (Stand nach dem Sync minus page_stats davor — der
// Import selbst schreibt keine page_stats) auf den kumulativen `imported_*`-
// Zaehler der Tageszeile buchen; „Meine Statistik" zieht ihn von Umfang und
// Tempo ab (docs/my-stats.md „Importe"). Non-fatal: `logger` braucht nur info/warn.
async function seedImportBaseline(bookId, userEmail, logger, label) {
  try {
    const { syncBook } = require('../routes/sync');
    const { db } = require('../db/connection');
    const { localIsoDate, localIsoDaysAgo } = require('./local-date');
    const sumStats = () => db.prepare(`
      SELECT COALESCE(SUM(chars), 0) AS chars, COALESCE(SUM(words), 0) AS words, COUNT(*) AS pages
      FROM page_stats WHERE book_id = ?
    `).get(bookId);
    // Tag vor dem Sync festhalten: ueber Mitternacht traefe das UPDATE sonst eine
    // Zeile, die der Sync nicht geschrieben hat.
    const today = localIsoDate();
    const yesterday = localIsoDaysAgo(1);
    // Umzug (.swbook) mit eigenem Verlauf: page_stats ist noch leer, der juengste
    // mitgebrachte Snapshot aber schon da. Sein Umfang wurde geschrieben — als
    // Import gebucht zoege die Statistik das ganze Buch ein zweites Mal ab.
    const known = sumStats();
    const before = known.pages > 0 ? known : (db.prepare(`
      SELECT COALESCE(chars, 0) AS chars, COALESCE(words, 0) AS words, COALESCE(page_count, 0) AS pages
        FROM book_stats_history WHERE book_id = ? ORDER BY recorded_at DESC LIMIT 1
    `).get(bookId) || known);
    const sync = () => syncBook(bookId, { session: { user: { email: userEmail } } }, { day: today });
    // Einzelne Abschnitte nicht geladen → kein Tages-Snapshot, also keine Zeile
    // fuer den Zaehler. Ein zweiter Anlauf holt den kurzen Aussetzer nach.
    if ((await sync())?.snapshot === false && (await sync())?.snapshot === false) {
      // Weiterbuchen hiesse: einen Stand ohne den Import als Vortag ablegen.
      logger.warn(`${label}: Abschnitte nicht vollstaendig lesbar, kein Tages-Snapshot — der Zuwachs zaehlt spaeter als geschrieben statt als Import.`);
      return;
    }
    const after = sumStats();
    const booked = db.prepare(`
      UPDATE book_stats_history
         SET imported_chars = imported_chars + ?, imported_words = imported_words + ?, imported_pages = imported_pages + ?
       WHERE book_id = ? AND recorded_at = ?
    `).run(Math.max(0, after.chars - before.chars), Math.max(0, after.words - before.words),
           Math.max(0, after.pages - before.pages), bookId, today);
    if (!booked.changes) {
      logger.warn(`${label}: kein Tages-Snapshot fuer ${today} — der Zuwachs zaehlt als geschrieben statt als Import.`);
    }
    // Nur ein FEHLENDER Vortag wird aus dem heutigen Stand angelegt (neues Buch,
    // ausgefallener Sync). Ein echter Nacht-Snapshot bleibt: ueberschrieben
    // verloere er, was heute vor dem Import geschrieben wurde, und verschoebe
    // den Zuwachs auf gestern. Den Import trennt dann allein der Zaehler.
    const seeded = db.prepare(`
      INSERT INTO book_stats_history (book_id, recorded_at, page_count, words, chars, tok, unique_words, chapter_count, avg_sentence_len, avg_lix, avg_flesch_de,
                                      imported_chars, imported_words, imported_pages)
      SELECT book_id, ?, page_count, words, chars, tok, unique_words, chapter_count, avg_sentence_len, avg_lix, avg_flesch_de,
             imported_chars, imported_words, imported_pages
        FROM book_stats_history WHERE book_id = ? AND recorded_at = ?
      ON CONFLICT(book_id, recorded_at) DO NOTHING
    `).run(yesterday, bookId, today);
    logger.info(seeded.changes
      ? `Vortags-Baseline gesetzt (${yesterday}) aus ${label}.`
      : `Vortags-Snapshot (${yesterday}) bleibt; ${label} zaehlt ueber den Import-Zaehler.`);
  } catch (e) {
    logger.warn(`Baseline-Snapshot nach ${label} fehlgeschlagen: ${e.message}`);
  }
}

module.exports = { seedImportBaseline };
