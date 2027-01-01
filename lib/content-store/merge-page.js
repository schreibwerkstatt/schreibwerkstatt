'use strict';
// Facade-Nachlauf fuer «Mit naechstem Abschnitt zusammenfuehren». Die Struktur
// (Text, Papierkorb, Umhaengen, Loeschen) ist eine Transaktion im Backend
// (backends/localdb-merge.js); hier laufen die Nachzuege, die auch savePage/
// splitPage machen. Ausgelagert, damit index.js unter dem LOC-Cap bleibt.
//
// Revisionen: A haelt den Stand VOR dem Zusammenfuehren (`before merge`) und
// danach den neuen Text mit Quelle 'merge' und Verweis auf B (`merge from #<B>`,
// gelesen von public/js/cards/page-revisions-card.js#splitLink). Die Revisionen
// von B fallen mit B; B selbst liegt im Papierkorb. Rueckgaengig = Revision
// «vor dem Zusammenfuehren» wiederherstellen + B aus dem Papierkorb holen.

const pageRevisions = require('../../db/page-revisions');
const bookOrder = require('../../db/book-order');
const localdbBackend = require('./backends/localdb');
const { searchIndex, citeIndex, xrefIndex } = require('./indexes');
const { emitBookChange } = require('../book-events');
const { kindsFromMoved, emitAnchorKinds } = require('./anchor-meta');
const logger = require('../../logger');

function _revision(page, source, summary, userEmail, client) {
  try {
    pageRevisions.insert({
      pageId: page.id ?? page.page_id, bookId: page.book_id, bodyHtml: page.html || '',
      source, userEmail, client, summary,
    });
  } catch (e) {
    logger.warn(`page_revisions insert fehlgeschlagen (${summary} page=${page.id}): ${e.message}`);
  }
}

/**
 * @param {number} pageId
 * @param {{ nextPageId: number, expectedUpdatedAt?: string|null,
 *           nextExpectedUpdatedAt?: string|null, deviceId?: string|null }} opts
 * @param {{ userEmail: string|null, client: string|null }} who
 */
async function mergePageWithNext(pageId, opts, { userEmail = null, client = null } = {}) {
  const before = await localdbBackend.loadPage(pageId);
  _revision(before, 'main', 'before merge', userEmail, client);

  const { page, merged, moved } = await require('./backends/localdb-merge').mergePageWithNext(pageId, {
    ...opts, userEmail, deviceId: opts?.deviceId || null,
  });
  const movedTxt = Object.entries(moved || {}).map(([k, n]) => `${k}=${n}`).join(' ') || 'keine';
  logger.info(`Abschnitte zusammengefuehrt: page=${pageId} ← ${merged.id} («${merged.name}», → Papierkorb), umgehaengt: ${movedTxt}`);

  _revision(page, 'merge', `merge from #${merged.id}`, userEmail, client);
  try {
    const { htmlToPlainText } = require('../html-text');
    const pageIndex = require('../page-index');
    const figures = pageIndex.loadBookFiguresForMentions(page.book_id);
    const text = htmlToPlainText(page.html || '');
    await pageIndex.writeFigureMentionsForPageAllUsers(page.id, page.book_id, text, figures, undefined, page.updated_at);
    await require('../catalog-mentions').writeCatalogMentionsForPage(page.id, page.book_id, text, undefined, undefined, page.updated_at);
  } catch (e) {
    logger.warn(`Figuren-Erwaehnungen nach merge page=${pageId} fehlgeschlagen: ${e.message}`);
  }
  searchIndex()?.remove('page', merged.id);
  searchIndex()?.upsertPage(page.id);
  await citeIndex()?.reindexPageCitationsSafe(page.id, page.html || '');
  await xrefIndex()?.reindexPageXrefsSafe(page.id, page.html || '');
  try { bookOrder.ensureTree(page.book_id); }
  catch (e) { logger.warn(`[content-store] ensureTree nach merge fehlgeschlagen (book=${page.book_id}): ${e.message}`); }
  emitBookChange(page.book_id, userEmail, opts?.deviceId || null);
  // Bearbeitungsstand immer: B's Stand faellt weg, A's kann sich aendern.
  emitAnchorKinds(page.book_id, ['redaktion', 'comments', ...kindsFromMoved(moved)]);
  return { page, merged };
}

module.exports = { mergePageWithNext };
