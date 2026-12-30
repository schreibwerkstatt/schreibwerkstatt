'use strict';
// Word-Rückläufer (docs/word-review.md) — Owner-Routen je Import. Das Einlesen
// selbst ist ein Job (routes/jobs/word-review.js); die einzelnen Vorschläge und
// Kommentare laufen über die Kommentar-Routen (routes/share/api.js, review.js).
//
//   GET    /share/api/review-imports?book_id=     Importe des Buchs (Owner: alle, sonst eigene)
//   GET    /share/api/review-imports/:id/open     offene Vorschläge mit page_id («alle annehmen»)
//   DELETE /share/api/review-imports/:id          Import samt Vorschlägen/Kommentaren entfernen
//
// «Alle annehmen» ersetzt im Browser je Abschnitt (Versionsprüfung wie beim
// einzelnen Vorschlag) und hält danach die Entscheide per PATCH .../suggestion fest.

const reviewImports = require('../../db/review-imports');
const { SHARE_CREATE_MIN_ROLE } = require('../../db/share-links');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { emitBookMeta } = require('../../lib/book-events');
const { resolveBidsToPages } = require('../../lib/share-helpers');
const { locateQuotes } = require('../../lib/quote-pages');
const logger = require('../../logger');
const { requireSession, guardImport } = require('./api');

function _row(r, me) {
  let report = [];
  try { report = r.report_json ? JSON.parse(r.report_json) : []; } catch { /* defekte Zeile: leer */ }
  const { report_json: _, ...rest } = r;
  return { ...rest, report, mine: r.created_by === me };
}

function register(router) {
  router.get('/api/review-imports', requireSession, (req, res) => {
    const bookId = parseInt(req.query.book_id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
    if (!guardBook(req, res, bookId, SHARE_CREATE_MIN_ROLE)) return;
    const me = sessionEmail(req);
    const rows = reviewImports.listImportsForBook(bookId)
      .filter(r => req.bookRole === 'owner' || r.created_by === me);
    res.json(rows.map(r => _row(r, me)));
  });

  router.get('/api/review-imports/:id/open', requireSession, async (req, res) => {
    const imp = guardImport(req, res, parseInt(req.params.id, 10));
    if (!imp) return;
    const rows = reviewImports.openSuggestionsOfImport(imp.origin.importId);
    const bids = new Set(rows.map(r => String(r.anchor_bid).toLowerCase()));
    const bidToPage = await resolveBidsToPages(imp.book_id, bids);
    const pageOf = (r) => bidToPage[String(r.anchor_bid).toLowerCase()] ?? null;
    // Absatz löschen, dessen Block weg ist: steht sein Text noch irgendwo (mit einem Nachbarn
    // verschmolzen), ist er nicht gelöscht.
    const lost = rows.filter(r => r.suggestion_kind === 'delete_block' && pageOf(r) == null && r.anchor_quote);
    const stands = new Map();
    if (lost.length) (await locateQuotes(imp.book_id, lost.map(r => ({ zitat: r.anchor_quote })), { exact: true })).forEach((id, i) => stands.set(lost[i].id, id));
    res.json(rows.map(r => ({ ...r, page_id: pageOf(r), text_page_id: stands.get(r.id) ?? null })));
  });

  router.delete('/api/review-imports/:id', requireSession, (req, res) => {
    const imp = guardImport(req, res, parseInt(req.params.id, 10));
    if (!imp) return;
    if (!reviewImports.deleteImport(imp.origin.importId, imp.book_id)) return res.status(404).json({ error_code: 'NOT_FOUND' });
    logger.info(`Word-Rücklauf #${imp.origin.importId} gelöscht`);
    emitBookMeta(imp.book_id, 'comments');
    res.json({ ok: true });
  });
}

module.exports = { register };
