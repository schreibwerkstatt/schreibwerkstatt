// Sprechweise der Figuren (`figures.stimme`) mit allen Namensspalten — Prüfgrundlage
// für Abschnitts-Lektorat und Abschnitts-Chat (lib/lektorat-soziolekt.js). Auch
// Figuren ohne Sprechweise: ihre Namen entscheiden, ob ein Namensteil eindeutig ist.

const { db } = require('../connection');
const { activeFigureSql } = require('./active');
const { figureAliasesSql } = require('./aliases');

/** Aktive Figuren eines Buchs/Users: [{ id, name, kurzname, weitere_namen, namenlos, aliases, stimme }]. */
function listFigureVoices(bookId, userEmail) {
  return db.prepare(`
    SELECT f.id, f.name, f.kurzname, f.weitere_namen, f.namenlos, f.stimme, ${figureAliasesSql('f')} AS aliases
      FROM figures f
     WHERE f.book_id = ? AND f.user_email IS ? AND ${activeFigureSql('f')}
     ORDER BY f.sort_order, f.id`).all(bookId, userEmail || null);
}

/** Abschnitte, die eine Figur am häufigsten nennen (Erwähnungs-Index), häufigste zuerst. */
function pagesNamingFigure(figureId, { excludePageId = null, limit = 3 } = {}) {
  return db.prepare(`
    SELECT page_id FROM page_figure_mentions
     WHERE figure_id = ? AND page_id IS NOT ?
     ORDER BY count DESC, page_id LIMIT ?`).all(figureId, excludePageId, limit).map(r => r.page_id);
}

module.exports = { listFigureVoices, pagesNamingFigure };
