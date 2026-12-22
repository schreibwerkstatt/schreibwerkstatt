'use strict';
// Gespeicherten Redundanz-Lauf (docs/redundanz.md) für die Anzeige filtern:
// was seit dem Lauf nicht mehr gilt, fällt heraus — ignorierte Paare, Paare
// mit einem Abschnitt, der nicht mehr im Buch steht, und Figuren-Paare mit
// einer Figur, die es nicht mehr gibt (zusammengeführt, von der
// Komplettanalyse neu angelegt). Der gespeicherte Lauf selbst bleibt
// unverändert; der nächste Scan räumt ihn ohnehin neu auf.
//
// Konsumenten: GET /redundancy/:book_id (routes/redundancy.js) und das
// Chat-Werkzeug list_redundancies (routes/jobs/chat-tools/tools-redundancy.js).

const redundancyDb = require('../db/redundancy');
const { listFigureNamesForUser } = require('../db/book-chat/figures');
const { redundancyPageOrder } = require('./redundancy-order');

const _key = (p) => Math.min(Number(p.a_id), Number(p.b_id)) + ':' + Math.max(Number(p.a_id), Number(p.b_id));

/**
 * Filtert einen Lauf (Rückgabe von redundancyDb.getLastRun) auf das, was noch
 * gilt. Liefert eine Kopie; `totalFound` sinkt um die entfernten sichtbaren
 * Paare. `order` (redundancyPageOrder) und `figures` (listFigureNamesForUser)
 * dürfen mitgegeben werden, wenn der Aufrufer sie ohnehin geladen hat.
 * Rückgabe: { run, order, figureById } — `run` null, wenn kein Lauf vorliegt.
 */
async function currentRunView(bookId, userEmail, run, { order = null, figures = null } = {}) {
  const pageOrder = order || await redundancyPageOrder(bookId, userEmail);
  const figureById = new Map((figures || listFigureNamesForUser(bookId, userEmail)).map(f => [Number(f.id), f]));
  if (!run) return { run: null, order: pageOrder, figureById };
  const dismissed = redundancyDb.dismissalSets(bookId, userEmail);

  const livePage = (p) => pageOrder.has(Number(p.a_id)) && pageOrder.has(Number(p.b_id))
    && !dismissed.page.has(_key(p));
  const liveFigure = (p) => figureById.has(Number(p.a_id)) && figureById.has(Number(p.b_id))
    && !dismissed.figure.has(_key(p));

  const filterSide = (src, live) => {
    const pairs = (src?.pairs || []).filter(live);
    const removed = (src?.pairs || []).length - pairs.length;
    return {
      ...src,
      pairs,
      hiddenPairs: (src?.hiddenPairs || []).filter(live),
      totalFound: Math.max(0, (src?.totalFound || 0) - removed),
    };
  };

  const view = { ...filterSide(run, livePage) };
  if (run.figures) view.figures = filterSide(run.figures, liveFigure);
  delete view._scan;
  return { run: view, order: pageOrder, figureById };
}

module.exports = { currentRunView };
