'use strict';

// Sync-Export-Route fuer Buch/Kapitel/Seite in pdf/html/txt/md/epub/docx.
// Default-Styling, kein Profil — Schnellpfad fuer "eben mal Kapitel als DOCX
// an Lektor". Custom-Profile gehen ueber /jobs/pdf-export (async).
//
// Filename: <scope>-<slug>-YYYY-MM-DD-hh-mm-ss.<ext> via buildExportFilename.
// BOM bei txt/md, sonst rohes Buffer.
//
// Reihenfolge wie POST /jobs/pdf-export: erst die Buch-ID aufloesen (Buch
// direkt, Kapitel/Abschnitt ueber den Content-Store; nicht aufloesbar → die
// Antwort des Guards auf ein fremdes Buch), dann guardBook(viewer), erst danach
// Inhalte laden. Sonst verrieten 404/400 BOOK_EMPTY/CHAPTER_EMPTY einem Fremden,
// welche Einheiten es gibt und ob sie leer sind.
//
// PDF wartet im Request auf den geteilten Satz-Slot (lib/pdf-render-slot.js);
// schliesst der Client die Verbindung vorher, bricht `signal` Warten und Satz ab.

const express = require('express');
const logger = require('../logger');
const { loadContents } = require('../lib/load-contents');
const { FORMATS } = require('../lib/export-builders');
const { buildExportFilename } = require('../lib/filenames');
const { toIntId } = require('../lib/validate');
const { setContext } = require('../lib/log-context');
const { buildExportMeta, sendExportBuffer } = require('../lib/export-send');
const { guardBook, sessionEmail, sendACLError, ACLError } = require('../lib/acl');
const contentStore = require('../lib/content-store');
const { recordUsageEvent } = require('../lib/usage-events');

const router = express.Router();

const VALID_SCOPES = new Set(['book', 'chapter', 'page']);

router.get('/:scope/:id/:fmt', async (req, res) => {
  const scope = String(req.params.scope || '').toLowerCase();
  const id = toIntId(req.params.id);
  const fmt = String(req.params.fmt || '').toLowerCase();

  if (!VALID_SCOPES.has(scope)) return res.status(400).json({ error_code: 'BAD_SCOPE' });
  if (!id) return res.status(400).json({ error_code: 'ID_REQUIRED' });
  const spec = FORMATS[fmt];
  if (!spec) return res.status(400).json({ error_code: 'BAD_FORMAT' });

  // 1) Buch-ID aufloesen, ohne Inhalte preiszugeben.
  let bookId = scope === 'book' ? id : null;
  if (scope !== 'book') {
    try {
      const row = scope === 'chapter'
        ? await contentStore.loadChapter(id, req)
        : await contentStore.loadPage(id, req);
      bookId = toIntId(row?.book_id);
    } catch (e) {
      if (e.status !== 404) {
        logger.error(`Export-Aufloesung fehlgeschlagen (scope=${scope}, id=${id}): ${e.message}`);
        return res.status(502).json({ error_code: 'EXPORT_FAILED' });
      }
    }
  }
  if (!bookId) {
    sendACLError(res, sessionEmail(req)
      ? new ACLError('NO_BOOK_ACCESS', 403)
      : new ACLError('NOT_LOGGED_IN', 401));
    return;
  }
  setContext({ book: bookId });
  // 2) Buch-ACL vor jeder Bestands- oder Leer-Frage.
  if (!guardBook(req, res, bookId, 'viewer')) return;

  // Verbindungsabbruch → Abbruch von Slot-Warten und Satz.
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });

  // 3) Inhalte laden.
  let bundle;
  try {
    // Schnell-Export eines Kapitels = ganzer Teilbaum (ein «Teil» ohne eigenen
    // Abschnitt ist sonst leer, ein gemischtes Kapitel verloere still seine
    // Unterkapitel).
    bundle = await loadContents({ scope, id, includeSubchapters: true }, req);
  } catch (e) {
    if (e.code === 'BOOK_EMPTY')      return res.status(400).json({ error_code: 'BOOK_EMPTY' });
    if (e.code === 'CHAPTER_EMPTY')   return res.status(400).json({ error_code: 'CHAPTER_EMPTY' });
    if (e.code === 'PAGE_EMPTY')      return res.status(400).json({ error_code: 'PAGE_EMPTY' });
    if (e.code === 'CHAPTER_NOT_FOUND') return res.status(404).json({ error_code: 'CHAPTER_NOT_FOUND' });
    if (e.status === 404) return res.status(404).json({ error_code: 'NOT_FOUND' });
    logger.error(`Export-Load fehlgeschlagen (scope=${scope}, id=${id}): ${e.message}`);
    return res.status(502).json({ error_code: 'EXPORT_FAILED' });
  }
  // Zwischen Aufloesung und Laden verschoben: unter der Pruefung fuer das
  // alte Buch nichts ausliefern.
  if (toIntId(bundle.book?.id) !== bookId) {
    sendACLError(res, new ACLError('NO_BOOK_ACCESS', 403));
    return;
  }

  const { pageIdsFromGroups } = require('../lib/bibliography');
  const buildOpts = await buildExportMeta(bundle.book?.id, fmt, {
    // Buch-Scope numeriert ueber das ganze Buch, Kapitel-/Seiten-Scope nur ueber
    // die exportierte Einheit (lib/bibliography.js).
    pageIds: scope === 'book' ? null : pageIdsFromGroups(bundle.groups),
    userEmail: sessionEmail(req),
  });
  buildOpts.signal = abort.signal;

  let buf;
  try {
    buf = await spec.build(bundle, buildOpts);
  } catch (e) {
    if (e?.name === 'AbortError' || abort.signal.aborted) {
      logger.info(`Export abgebrochen — Verbindung geschlossen (scope=${scope}, id=${id}, fmt=${fmt})`);
      return;
    }
    logger.error(`Export-Build fehlgeschlagen (scope=${scope}, id=${id}, fmt=${fmt}): ${e.message}`);
    return res.status(502).json({ error_code: 'EXPORT_FAILED' });
  }

  if (abort.signal.aborted) return;
  const { resolveSlug } = require('../lib/export-builders/shared');
  const slug = resolveSlug(bundle);
  const filename = buildExportFilename({ prefix: scope, slug, ext: spec.ext || fmt, date: new Date() });

  const scopeDetail = scope === 'chapter' && bundle.chapter?.id ? `, chapter=${bundle.chapter.id}`
                    : scope === 'page'    && bundle.page?.id    ? `, page=${bundle.page.id}`
                    : '';
  const sizeKb = Math.round((Buffer.isBuffer(buf) ? buf.length : Buffer.byteLength(buf)) / 1024);
  logger.info(`Export «${filename}» (${sizeKb} KB, scope=${scope}${scopeDetail}, fmt=${fmt})`);

  recordUsageEvent({ userEmail: sessionEmail(req), event: 'export.download', bookId, meta: { via: 'quick', format: fmt, scope } });
  sendExportBuffer(res, { spec, buf, filename });
});

module.exports = router;
