'use strict';
// Gemeinsamer Vorspann der Datei-Exporte (PDF, DOCX, EPUB): welche Einheit, in
// welchem Buch, aus Fassung oder Live-Stand.
//
//   resolveExportBookId — POST-Handler: Buch-ID der Einheit, Log-Kontext, Buch-ACL.
//   loadExportBundle    — Job-Runner: Bundle der Einheit, bei Fassung samt
//                         eingefrorener Publikation.
//
// Konsumenten: routes/jobs/pdf-export.js, routes/jobs/docx-export.js,
// routes/jobs/epub-export.js.

const contentStore = require('../../../lib/content-store');
const { loadContents } = require('../../../lib/load-contents');
const { getSnapshot } = require('../../../db/book-snapshots');
const { snapshotToBundle, snapshotPublication } = require('../../../lib/snapshot-export');
const { guardBook, sessionEmail, sendACLError, ACLError } = require('../../../lib/acl');
const { toIntId } = require('../../../lib/validate');
const { setContext } = require('../../../lib/log-context');
const { i18nError } = require('./jobs');
const { leseprobeGroups } = require('../../../lib/leseprobe');

/**
 * Buch-ID der Export-Einheit auflösen und die Buch-ACL (viewer) prüfen — vor jeder
 * weiteren Bestandsfrage (Profil, Fassung), sonst beantwortet der Server einem
 * Fremden, ob es die Fassung gibt. scope='book' (inkl. Fassung) → entityId, sonst
 * über den Content-Store. Nicht auflösbar → exakt die Antwort des Guards auf ein
 * fremdes Buch (401 ohne Login, sonst 403 NO_BOOK_ACCESS): eine eigene 404
 * verriete, welche Kapitel-/Abschnitts-IDs es gibt.
 * @returns {Promise<number|null>} Buch-ID; null = Antwort ist schon raus.
 */
async function resolveExportBookId(req, res, scope, entityId) {
  let bookId = scope === 'book' ? entityId : null;
  if (scope !== 'book') {
    try {
      const row = scope === 'chapter'
        ? await contentStore.loadChapter(entityId, req)
        : await contentStore.loadPage(entityId, req);
      bookId = toIntId(row?.book_id);
    } catch (e) {
      if (e.status !== 404) { res.status(502).json({ error_code: 'CONTENT_LOAD_FAILED' }); return null; }
    }
  }
  if (!bookId) {
    sendACLError(res, sessionEmail(req)
      ? new ACLError('NO_BOOK_ACCESS', 403)
      : new ACLError('NOT_LOGGED_IN', 401));
    return null;
  }
  setContext({ book: bookId });
  if (!guardBook(req, res, bookId, 'viewer')) return null;
  return bookId;
}

/**
 * Bundle der Einheit laden. snapshotId gesetzt → aus dem selbsttragenden
 * Fassungs-Stand (scope ist dann immer 'book', entityId = bookId), dazu die
 * eingefrorene Publikation der Fassung (`frozenPub`, sonst null). Sonst Live-Inhalt.
 * `leseprobe` ({ unit, n } aus lib/leseprobe.js#parseLeseprobe, nur Buch-Scope)
 * kürzt die Gruppen auf den Buchanfang; `bundle.leseprobe` trägt dann Umfang
 * und Schnitt (Abschnitte, Zeichen) für Log und Job-Ergebnis.
 * @returns {Promise<{ bundle: object, frozenPub: object|null }>}
 */
async function loadExportBundle({ scope, entityId, includeSubchapters, snapshotId = null, leseprobe = null }) {
  const r = await _loadBundle({ scope, entityId, includeSubchapters, snapshotId });
  if (!leseprobe || scope !== 'book') return r;
  const cut = leseprobeGroups(r.bundle.groups, leseprobe);
  return {
    ...r,
    bundle: { ...r.bundle, groups: cut.groups, leseprobe: { ...leseprobe, pages: cut.pages, chars: cut.chars } },
  };
}

async function _loadBundle({ scope, entityId, includeSubchapters, snapshotId }) {
  if (!snapshotId) {
    return { bundle: await loadContents({ scope, id: entityId, includeSubchapters }), frozenPub: null };
  }
  const snap = getSnapshot(entityId, snapshotId);
  if (!snap) throw i18nError('job.error.snapshotNotFound');
  let content;
  try { content = JSON.parse(snap.content_json); }
  catch { throw i18nError('job.error.snapshotCorrupt'); }
  const bundle = snapshotToBundle(content, { bookId: entityId });
  if (!bundle.groups.length) throw i18nError('job.error.snapshotCorrupt');
  return { bundle, frozenPub: snapshotPublication(snap.publication_json) };
}

module.exports = { resolveExportBookId, loadExportBundle };
