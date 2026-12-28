'use strict';
// Ein Buch (oder eine Fassung, eine Leseprobe) als Word-Dokument rendern: der
// Weg des Word-Export-Jobs (routes/jobs/docx-export.js), geteilt mit dem
// Einreichungs-Paket (routes/jobs/submission-package.js). Lädt das Bundle,
// Publikationsdaten (Titelei, Autorname), Quellenverzeichnis und die
// Kontaktdaten des Buch-Owners für die Titelseite. Kein KI-Call.

const { loadExportBundle } = require('./export-scope');
const { getBookSettings } = require('../../../db/schema');
const { getOwnerEmail } = require('../../../db/book-access');
const { getUser } = require('../../../db/app-users');
const { bookContact } = require('../../../lib/book-contact');
const bp = require('../../../db/book-publication');
const { runTask } = require('../../../lib/worker-task');
const { buildBibliography, pageIdsFromGroups } = require('../../../lib/bibliography');
const { bookIdOf } = require('../../../lib/export-builders/shared');
const { leseprobeDocxConfig } = require('../../../lib/leseprobe');
const { openThreadsForExport } = require('../../../db/review-imports');

function _resolveAuthor(bookId) {
  try {
    const ownerEmail = getOwnerEmail(bookId);
    if (ownerEmail) return getUser(ownerEmail)?.display_name || '';
  } catch { /* nicht aufloesbar */ }
  return '';
}

/**
 * @param {object} a
 * @param {'book'|'chapter'|'page'} a.scope
 * @param {number} a.entityId     Buch-, Kapitel- oder Abschnitts-ID
 * @param {object} a.config       Word-Profil-Config (lib/docx-export-defaults.js)
 * @param {string} a.userEmail    exportierendes Konto (Quellen, Review-Sichtbarkeit)
 * @param {boolean} [a.includeSubchapters]
 * @param {AbortSignal|null} [a.signal]  bricht Warten und Rendern ab
 * @param {number|null} [a.snapshotId]  Fassung statt Live-Text
 * @param {{unit, n}|null} [a.leseprobe] nur der Buchanfang (lib/leseprobe.js)
 * @param {{allLinks}|null} [a.review]  offene Kommentare als Word-Änderungen
 * @returns {Promise<{ buffer: Buffer, bundle: object, opts: object }>}
 */
async function renderBookDocx({ signal = null, scope, entityId, config, userEmail, includeSubchapters = false, snapshotId = null, leseprobe = null, review = null }) {
  const { bundle } = await loadExportBundle({ scope, entityId, includeSubchapters: !!includeSubchapters, snapshotId, leseprobe });
  const { book } = bundle;
  // Buch-ID aus dem Bundle; ohne Buch faellt nur der Buch-Scope auf seine
  // eigene ID zurueck (bei Kapitel/Seite ist entityId keine Buch-ID).
  const bookId = bookIdOf(book) ?? (scope === 'book' ? entityId : null);
  const settings = bookId ? getBookSettings(bookId) : null;
  const lang = settings?.language || 'de';
  const opts = leseprobe
    ? { lang, region: settings?.region || null, config: leseprobeDocxConfig(config), scope: 'leseprobe' }
    : { lang, region: settings?.region || null, config, scope };
  if (bookId) {
    // Quellenverzeichnis + Kurzbeleg-Kontext der gerenderten Einheit
    // (lib/bibliography.js). Nummern im numerischen Stil folgen der Einheit.
    opts.bibliography = await buildBibliography({
      bookId,
      pageIds: scope === 'book' ? null : pageIdsFromGroups(bundle.groups),
      userEmail,
    });
    const meta = bp.getMeta(bookId);
    opts.meta = meta;
    // Publikationsname (book_publication.author_name) uebersteuert den Account-Namen.
    opts.author = (meta.author_name || '').trim() || _resolveAuthor(bookId);
  } else {
    opts.author = '';
  }
  // Kontaktblock der Titelseite: Kontaktdaten des Buch-Owners, nicht des
  // exportierenden Kontos (lib/book-contact.js).
  opts.contact = bookId ? bookContact(bookId) : null;
  // Offene Vorschläge + Kommentare als Word-Änderungen (docs/word-review.md);
  // Sichtbarkeit wie in den Owner-Leisten.
  if (review && bookId) opts.reviewThreads = openThreadsForExport(userEmail, bookId, { allLinks: review.allLinks });
  const { buffer, reviewStats } = await runTask('buildDocx', [bundle, opts], { signal });
  if (reviewStats) opts.reviewStats = reviewStats;
  return { buffer, bundle, opts };
}

module.exports = { renderBookDocx };
