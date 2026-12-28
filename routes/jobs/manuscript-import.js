'use strict';

// Manuskript-Import: EIN Dokument (Word/ODT/AbiWord/Legacy-Word) wird anhand
// seiner Ueberschriften-Ebenen in Kapitel und Seiten zerlegt. Der User bestimmt
// pro Ebene die Rolle (h1 = Kapitel, h2 = Seite, …) — die Zuordnung ist der
// ganze Sinn des Features, denn es gibt keine Konvention, an der ein Parser
// erkennen koennte, ob ein h2 ein Unterkapitel oder eine Seite sein soll.
//
// Zwei Eintrittspunkte, EINE Zerlegungslogik (lib/import-parsers/manuscript-split):
//   POST /jobs/manuscript-import/preview  → synchron, schreibt nichts, liefert
//        die Gliederung + gefundene Ueberschriften-Verteilung. Kein KI-Call,
//        darum ausserhalb der Job-Queue (Muster wie /sources/lookup).
//   POST /jobs/manuscript-import          → Job-Queue, legt Kapitel + Seiten an.
//
// Der Dokument-Buffer landet beim POST in `manuscriptBuffers` und wird vom
// Worker konsumiert (Muster wie folder-import).

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  createJob, enqueueJob, findActiveJobId, isJobActive, throwIfCancelled, jobAbortSignal,
} = require('./shared');
const contentStore = require('../../lib/content-store');
const { extOf, SUPPORTED_EXTS } = require('../../lib/import-parsers/dispatch');
const {
  parseHeadingMap, serializeHeadingMap,
} = require('../../lib/import-parsers/manuscript-split');
const { toIntId } = require('../../lib/validate');
const { setContext } = require('../../lib/log-context');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { createOwnedBook, discardImportedBook, bookNameError, BOOK_NAME_MAX } = require('../../lib/book-create');
const { runTask } = require('../../lib/worker-task');
const { ImportBufferStore, contentHash } = require('../../lib/import-buffers');
const { makeImportRollback } = require('../../lib/import-rollback');
const { makeImportAudit, warningKey } = require('../../lib/import-audit');
const { getBookLocale } = require('../../db/schema');
const logger = require('../../logger');
const { seedImportBaseline } = require('../../lib/import-baseline');

const router = express.Router();

const MAX_DOC_BYTES = 50 * 1024 * 1024;
const BUFFER_TTL_MS = 30 * 60 * 1000;
const PREVIEW_NODE_CAP = 400;

// jobId -> { buffer, userEmail, filename }. Deckel: lib/import-buffers.js.
const manuscriptBuffers = new ImportBufferStore({
  ttlMs: BUFFER_TTL_MS,
  maxPerUser: 1,
  maxTotalBytes: 4 * MAX_DOC_BYTES,
  isLive: isJobActive,
});

// Vorschau laeuft synchron und parst bis zu 50 MB: je User eine zur Zeit,
// sonst stapeln wiederholte Klicks die Parser-Last.
const previewInFlight = new Set();

// Namen fuer Seiten/Kapitel ohne eigene Ueberschrift. Buch-Locale entscheidet,
// nicht hartcodiert deutsch (gleiche Regel wie die Monatsnamen im Folder-Import).
// Ohne Buch (neues Buch, Vorschau dazu) gilt die Sprache, die ein neues Buch
// des Users bekaeme (getBookSettings → ownerDefaults). Vorschau und Import
// rufen dieselbe Funktion, damit die Vorschau dieselben Namen zeigt.
function _fallbackNames(bookId, userEmail) {
  const en = getBookLocale(bookId || null, userEmail).startsWith('en');
  return en
    ? { untitledPage: 'Section', untitledChapter: 'Chapter' }
    : { untitledPage: 'Abschnitt', untitledChapter: 'Kapitel' };
}

/** Datei lesen und gliedern: `{ parsed: { warnings }, split, headingCounts }`. */
async function _parseDocument(filename, buffer, splitOpts, signal = null) {
  const ext = extOf(filename);
  if (!SUPPORTED_EXTS.has(ext)) {
    const err = i18nError('job.error.unsupportedDocument');
    err.error_code = 'UNSUPPORTED_EXT';
    throw err;
  }
  let res;
  try {
    res = await runTask('parseImport', [filename, buffer, splitOpts], { signal });
  } catch (e) {
    // Entpackt zu gross (DOCX/ODT sind ZIPs, lib/zip-limits.js): eigener Code
    // statt PARSE_FAILED, die i18n-Meldung steht schon im Fehler.
    if (e.name === 'ZipLimitError') e.error_code = 'DOCUMENT_TOO_LARGE';
    throw e;
  }
  if (!res) {
    const err = i18nError('job.error.unsupportedDocument');
    err.error_code = 'UNSUPPORTED_EXT';
    throw err;
  }
  return res;
}

// Gliederung fuer die Vorschau: nur Namen + Zeichenzahl, kein HTML (der Body
// eines Romans waere sonst zweimal ueber die Leitung).
function _outline(nodes, cap = { left: PREVIEW_NODE_CAP }) {
  const out = [];
  for (const n of nodes) {
    if (cap.left <= 0) break;
    cap.left -= 1;
    if (n.type === 'chapter') out.push({ type: 'chapter', name: n.name, children: _outline(n.children, cap) });
    else out.push({ type: 'page', name: n.name, chars: n.html.replace(/<[^>]*>/g, '').trim().length });
  }
  return out;
}

function _countOutline(nodes) {
  let n = 0;
  for (const x of nodes) {
    n += 1;
    if (x.children) n += _countOutline(x.children);
  }
  return n;
}

async function runManuscriptImportJob(jobId, { userEmail, mode, bookName, bookId, headingMap, keepHeadings }) {
  const log = makeJobLogger(jobId);
  const { entries: auditLog, audit } = makeImportAudit(log);
  let createdBookId = null;   // nur new-book: Rueckbau bei Abbruch/Fehler
  const rollback = makeImportRollback(userEmail, log);   // nur merge
  try {
    const entry = manuscriptBuffers.get(jobId);
    if (!entry) throw i18nError('job.error.importBufferMissing');

    updateJob(jobId, { progress: 8, statusText: 'job.manuscript-import.parsing' });
    const names = _fallbackNames(mode === 'merge' ? bookId : null, userEmail);
    const { parsed, split } = await _parseDocument(entry.filename, entry.buffer,
      { headingMap, keepHeadings, ...names }, jobAbortSignal(jobId));
    const docWarnings = parsed.warnings || [];
    for (const w of docWarnings) audit('warn', warningKey(w.code), w);

    updateJob(jobId, { progress: 20, statusText: 'job.manuscript-import.splitting' });
    audit('info', 'importLog.mapping', { chapters: split.chapterCount, pages: split.pageCount });
    for (const w of split.warnings) audit('warn', warningKey(w.code), w);
    if (!split.pageCount) throw i18nError('job.error.noPagesFound');

    let effBookId = bookId;
    if (mode === 'new-book') {
      updateJob(jobId, { progress: 25, statusText: 'job.manuscript-import.creatingBook' });
      const created = await createOwnedBook({ name: bookName }, userEmail, { session: { user: { email: userEmail } } }, { via: 'manuscript-import' });
      effBookId = created.id;
      createdBookId = created.id;
      audit('info', 'importLog.bookCreated', { name: bookName });
    }
    if (!effBookId) throw i18nError('job.error.bookMissing');
    setContext({ book: effBookId });

    const ctx = { session: { user: { email: userEmail } } };
    const totalNodes = _countOutline(split.nodes) || 1;
    let done = 0;
    let chaptersCreated = 0;
    let pagesCreated = 0;
    const failures = [];

    // Namens-Dedup unter GESCHWISTERN, nicht buchweit: zwei gleichnamige
    // Ueberschriften nebeneinander waeren im Organizer nicht unterscheidbar,
    // dieselbe Kapitel-Ueberschrift in zwei verschiedenen Teilen dagegen schon.
    // Kapitel und Seiten zaehlen getrennt — eine Seite traegt bewusst den Namen
    // ihres Kapitels, wenn das Dokument keine eigene Seiten-Ueberschrift hat.
    const uniqueName = (seen, type, raw) => {
      const base = raw || '—';
      const key = `${type}|${base}`;
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      return n ? `${base} (${n + 1})` : base;
    };

    const tick = (label) => {
      throwIfCancelled(jobId);
      done += 1;
      updateJob(jobId, {
        progress: 30 + Math.round(62 * (done / totalNodes)),
        statusText: 'job.manuscript-import.creating',
        statusParams: { name: label, current: done, total: totalNodes },
      });
    };

    // Liefert die angelegten Knoten als book_order-Teilbaum. Scheitert ein
    // Kapitel, haengen seine Kinder dort, wo sie auch in der DB landen: beim
    // Elternteil.
    async function walk(nodes, parentChapterId, depth) {
      let position = 1;
      const seen = new Map();
      const out = [];
      for (const node of nodes) {
        if (node.type === 'chapter') {
          tick(node.name);
          let chapterId = null;
          try {
            const ch = await contentStore.createChapter(
              { book_id: effBookId, name: uniqueName(seen, 'chapter', node.name), parent_chapter_id: parentChapterId, position },
              ctx,
            );
            chapterId = ch.id;
            rollback.chapter(ch.id);
            chaptersCreated += 1;
          } catch (e) {
            log.warn(`createChapter fail «${node.name}»: ${e.message}`);
            audit('warn', 'importLog.chapterFailed', { name: node.name });
            failures.push({ name: node.name, reason: 'CHAPTER_FAILED' });
          }
          position += 1;
          // Kapitel unterhalb MAX_CHAPTER_DEPTH=3 kann der Splitter nicht
          // liefern; der Guard bleibt trotzdem, damit ein spaeterer Rollen-
          // Zusatz nicht still eine vierte Ebene anlegt.
          const children = await walk(node.children, chapterId ?? parentChapterId, depth + 1);
          if (chapterId) out.push({ type: 'chapter', id: chapterId, children });
          else out.push(...children);
        } else {
          tick(node.name);
          try {
            const pg = await contentStore.createPage(
              { book_id: effBookId, chapter_id: parentChapterId, name: uniqueName(seen, 'page', node.name), html: node.html },
              ctx,
            );
            if (pg?.id) out.push({ type: 'page', id: pg.id });
            rollback.page(pg?.id);
            pagesCreated += 1;
          } catch (e) {
            log.warn(`createPage fail «${node.name}»: ${e.message}`);
            audit('warn', 'importLog.pageFailed', { name: node.name });
            failures.push({ name: node.name, reason: 'PAGE_FAILED' });
          }
        }
      }
      return out;
    }
    const createdTree = await walk(split.nodes, null, 1);
    contentStore.appendImportedTree(effBookId, createdTree);
    // Ab hier steht das Buch vollstaendig — ein spaeterer Fehler (Baseline)
    // nimmt es nicht mehr zurueck.
    createdBookId = null;
    rollback.commit();

    audit('info', 'importLog.doneManuscript', { pages: pagesCreated, chapters: chaptersCreated, failed: failures.length });

    if (pagesCreated > 0) {
      updateJob(jobId, { progress: 95, statusText: 'job.manuscript-import.syncing' });
      await seedImportBaseline(effBookId, userEmail,
        log, 'Manuskript-Import');
    }

    completeJob(jobId, {
      bookId: effBookId,
      pagesCreated,
      chaptersCreated,
      headingMap: serializeHeadingMap(headingMap),
      headingCounts: split.headingCounts,
      outline: _outline(split.nodes),
      outlineTruncated: _countOutline(split.nodes) > PREVIEW_NODE_CAP,
      skipped: failures,
      warnings: [...docWarnings, ...split.warnings],
      auditLog,
    });
  } catch (e) {
    if (e?.name !== 'AbortError') log.error(`manuscript-import job ${jobId}: ${e.message}`, { stack: e.stack });
    if (createdBookId) await discardImportedBook(createdBookId, userEmail);
    else await rollback.undo();
    failJob(jobId, e);
  } finally {
    manuscriptBuffers.delete(jobId);
  }
}

const rawDocBody = express.raw({
  type: [
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'application/msword',
  ],
  limit: MAX_DOC_BYTES + 1,
});

// Body-Guards, die Preview und Import teilen. Liefert null, wenn die Antwort
// schon raus ist (Muster wie routes/research-acl.js).
function _guardBody(req, res) {
  if (!req.body || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error_code: 'EMPTY_BODY' });
    return null;
  }
  if (req.body.length > MAX_DOC_BYTES) {
    res.status(413).json({ error_code: 'DOCUMENT_TOO_LARGE' });
    return null;
  }
  const filename = String(req.query?.filename || '').trim();
  if (!SUPPORTED_EXTS.has(extOf(filename))) {
    res.status(400).json({ error_code: 'UNSUPPORTED_EXT' });
    return null;
  }
  return { filename, headingMap: parseHeadingMap(req.query?.map), keepHeadings: req.query?.keep_headings === '1' };
}

router.post('/manuscript-import/preview', rawDocBody, async (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const guarded = _guardBody(req, res);
  if (!guarded) return;
  // Zielbuch (merge) nur fuer die Standardnamen in dessen Sprache — gelesen
  // wird es nur mit Schreibrecht, wie beim Import selbst.
  const bookId = req.query?.book_id ? toIntId(req.query.book_id) : null;
  if (req.query?.book_id && !bookId) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  if (bookId && !guardBook(req, res, bookId, 'editor')) return;
  const lockKey = String(userEmail).toLowerCase();
  if (previewInFlight.has(lockKey)) return res.status(429).json({ error_code: 'PREVIEW_PENDING' });
  previewInFlight.add(lockKey);
  try {
    const { parsed, split, headingCounts } = await _parseDocument(guarded.filename, req.body, {
      headingMap: guarded.headingMap,
      keepHeadings: guarded.keepHeadings,
      ..._fallbackNames(bookId, userEmail),
    });
    res.json({
      headingMap: serializeHeadingMap(guarded.headingMap),
      headingCounts,
      chapterCount: split.chapterCount,
      pageCount: split.pageCount,
      outline: _outline(split.nodes),
      outlineTruncated: _countOutline(split.nodes) > PREVIEW_NODE_CAP,
      warnings: [...(parsed.warnings || []), ...split.warnings],
    });
  } catch (e) {
    if (e.error_code) return res.status(e.error_code === 'DOCUMENT_TOO_LARGE' ? 413 : 400).json({ error_code: e.error_code });
    logger.warn(`manuscript-import preview fail: ${e.message}`);
    res.status(422).json({ error_code: 'PARSE_FAILED' });
  } finally {
    previewInFlight.delete(lockKey);
  }
});

router.post('/manuscript-import', rawDocBody, async (req, res) => {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });

  const mode = (req.query?.mode === 'merge') ? 'merge' : 'new-book';
  const bookName = String(req.query?.book_name || '').trim();
  const bookId = mode === 'merge' ? toIntId(req.query?.book_id) : null;

  if (mode === 'new-book' && !bookName) return res.status(400).json({ error_code: 'BOOK_NAME_REQUIRED' });
  if (mode === 'new-book' && bookNameError(bookName)) {
    return res.status(400).json({ error_code: 'NAME_TOO_LONG', params: { max: BOOK_NAME_MAX } });
  }
  if (mode === 'merge' && !bookId) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });

  const guarded = _guardBody(req, res);
  if (!guarded) return;

  if (mode === 'merge') {
    if (!guardBook(req, res, bookId, 'editor')) return;
  }

  // Doppel-Klick-Schutz ueber den INHALT: ein anderes Dokument mit gleichem
  // Buchnamen bzw. Zielbuch ist ein eigener Import, nicht derselbe.
  const hash = contentHash(req.body);
  const dedupKey = mode === 'merge' ? `merge:${bookId}:${hash}` : `new:${bookName}:${hash}`;
  const existing = findActiveJobId('manuscript-import', dedupKey, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const admission = manuscriptBuffers.admissionError(userEmail, req.body.length);
  if (admission) return res.status(429).json({ error_code: admission });

  const jobId = createJob(
    'manuscript-import',
    bookId || 0,
    userEmail,
    'job.label.manuscriptImportBook',
    { name: bookName || `Book #${bookId}` },
    dedupKey,
  );
  manuscriptBuffers.put(jobId, { buffer: req.body, userEmail, filename: guarded.filename });

  enqueueJob(jobId, () => runManuscriptImportJob(jobId, {
    userEmail, mode, bookName, bookId,
    headingMap: guarded.headingMap,
    keepHeadings: guarded.keepHeadings,
  }));
  res.status(202).json({ jobId });
});

module.exports = { manuscriptImportRouter: router, runManuscriptImportJob, manuscriptBuffers, _previewInFlight: previewInFlight };
