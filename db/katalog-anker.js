'use strict';
// Lesepfad für den Katalog-Anker der Komplettanalyse: die Bestandsfiguren und
// -schauplätze eines Buchs/Users mit stabiler Zeilen-id, Namensvarianten und Typ.
// Der Job zeigt sie der Extraktion, damit das Modell sagt, welche Bestandszeile es
// meint (routes/jobs/komplett/katalog-anker.js).
const { db } = require('./connection');
require('./migrations');
const { listFigureAliasesByFigure } = require('./figures/aliases');

function listKatalogAnker(bookId, userEmail) {
  const em = userEmail || null;
  const figuren = db.prepare(`
    SELECT id, COALESCE(ki_name, name) AS ki_name, name, kurzname, typ, stale
      FROM figures WHERE book_id = ? AND user_email IS ?
     ORDER BY stale, sort_order, id`).all(bookId, em);
  const aliasesByFig = listFigureAliasesByFigure(bookId, em);
  for (const f of figuren) f.aliases = aliasesByFig.get(f.id) || [];
  const orte = db.prepare(`
    SELECT id, COALESCE(ki_name, name) AS ki_name, name, typ, stale
      FROM locations WHERE book_id = ? AND user_email IS ?
     ORDER BY stale, sort_order, id`).all(bookId, em);
  return { figuren, orte };
}

/** Szenen eines Buchs/Users in Lesereihenfolge, ausgemusterte inbegriffen (`stale`). Namen
 *  von Kapitel und Abschnitt kennt der Aufrufer aus dem geladenen Buch. */
function listSzenenAnker(bookId, userEmail) {
  return db.prepare(`SELECT id, titel, chapter_id, page_id, stale FROM figure_scenes
     WHERE book_id = ? AND user_email IS ? ORDER BY sort_order, id`).all(bookId, userEmail || null);
}

// Aktive Orte, die die Analyse liefern kann: ein selbst angelegter Ort, den sie nie
// gefunden hat (ki_name NULL), zählt nicht — sonst hielte der Kollaps-Riegel einen
// gültigen Lauf für kollabiert, nur weil der Autor viele Orte selbst erfasst hat.
function countActiveLocations(bookId, userEmail) {
  return db.prepare(`SELECT COUNT(*) AS c FROM locations WHERE book_id = ? AND user_email IS ? AND stale = 0
      AND (manually_created = 0 OR ki_name IS NOT NULL)`)
    .get(bookId, userEmail || null).c;
}

module.exports = { listKatalogAnker, listSzenenAnker, countActiveLocations };
