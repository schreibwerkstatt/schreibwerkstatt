'use strict';
// Word-Rücklauf importieren (docs/word-review.md): eine vom Verlag/Lektorat
// mit Änderungsverfolgung überarbeitete DOCX-Datei. Jede Änderung (w:ins/w:del)
// und jeder Word-Kommentar wird ein Vorschlag bzw. Kommentar am Block des
// Buchs — Zeilen in share_comments mit Herkunft review_imports, angenommen und
// abgelehnt in den Owner-Leisten (Notebook-Leseansicht, Bucheditor).
//
//   POST /jobs/word-review/preview?book_id=&filename=  → synchron, schreibt nichts.
//        Kein KI-Call, darum ausserhalb der Queue (Muster manuscript-import).
//   POST /jobs/word-review?book_id=&filename=          → Job-Queue, legt an.
//
// Der Buffer landet beim POST in `reviewBuffers` und wird vom Worker konsumiert.

const express = require('express');
const {
  makeJobLogger, updateJob, completeJob, failJob, i18nError,
  createJob, enqueueJob, findActiveJobId, isJobActive,
} = require('./shared');
const contentStore = require('../../lib/content-store');
const { readReviewDocx } = require('../../lib/docx-review/parse');
const { deriveReview } = require('../../lib/docx-review/derive');
const { blocksFromPages } = require('../../lib/docx-review/blocks');
const reviewImports = require('../../db/review-imports');
const shareLinks = require('../../db/share-links');
const { toIntId } = require('../../lib/validate');
const { setContext } = require('../../lib/log-context');
const { guardBook, sessionEmail } = require('../../lib/acl');
const { emitBookMeta } = require('../../lib/book-events');
const { ZipLimitError } = require('../../lib/zip-limits');
const { ImportBufferStore } = require('../../lib/import-buffers');
const logger = require('../../logger');

const router = express.Router();

const MAX_DOC_BYTES = 50 * 1024 * 1024;
const FILENAME_MAX = 200;
// Wer einen Rücklauf importiert, darf ihn auch übernehmen: dieselbe Rolle wie
// fürs Anlegen eines Share-Links (Owner-Aktionen an Kommentaren, routes/share/api.js).
const MIN_ROLE = shareLinks.SHARE_CREATE_MIN_ROLE;

const reviewBuffers = new ImportBufferStore({
  ttlMs: 30 * 60 * 1000,
  maxPerUser: 1,
  maxTotalBytes: 4 * MAX_DOC_BYTES,
  isLive: isJobActive,
});

/** Aktuelle Blöcke des Buchs (Lesereihenfolge, Content-Store-Facade). */
async function loadBookBlocks(bookId) {
  const metas = await contentStore.listPages(bookId);
  const pages = [];
  for (const m of metas) {
    const pd = await contentStore.loadPage(m.id);
    pages.push({ id: m.id, html: pd?.html || '' });
  }
  return blocksFromPages(pages);
}

// Bereits vorhandene Vorschläge/Kommentare des Buchs, in jedem Zustand: ein
// erneuter Import derselben Datei — oder ein Rücklauf, der exportierte
// Vorschläge unverändert zurückbringt — legt sie nicht doppelt an, und was in
// der App schon erledigt oder entschieden ist, kommt nicht als neu zurück.
// Kommentare tragen ihre Antworten mit: neue Word-Antworten auf einen
// vorhandenen Faden hängt derive.js dort an.
function existingOf(ownerEmail, bookId) {
  const rows = shareLinks.listCommentsByOwnerBook(ownerEmail, bookId, { allLinks: true });
  const repliesOf = new Map();
  for (const r of rows) {
    if (!r.parent_id) continue;
    if (!repliesOf.has(r.parent_id)) repliesOf.set(r.parent_id, []);
    repliesOf.get(r.parent_id).push(r.body);
  }
  return {
    suggestions: rows.filter(r => !r.parent_id && r.suggestion_text != null)
      .map(r => ({ bid: r.anchor_bid, quote: r.anchor_quote, text: r.suggestion_text, kind: r.suggestion_kind || 'replace' })),
    comments: rows.filter(r => !r.parent_id && r.suggestion_text == null)
      .map(r => ({ id: r.id, bid: r.anchor_bid, body: r.body, replies: repliesOf.get(r.id) || [] })),
  };
}

async function analyse(buffer, bookId, userEmail) {
  let doc;
  try {
    doc = await readReviewDocx(buffer);
  } catch (e) {
    if (e instanceof ZipLimitError) { e.error_code = 'DOCUMENT_TOO_LARGE'; throw e; }
    const err = i18nError('job.error.wordReviewUnreadable');
    err.error_code = 'PARSE_FAILED';
    throw err;
  }
  const blocks = await loadBookBlocks(bookId);
  const foreignBook = !!(doc.origin.bookId && doc.origin.bookId !== bookId);
  const result = deriveReview(doc, blocks, { existing: existingOf(userEmail, bookId), foreignBook });
  return { doc, result, foreignBook };
}

function summary({ doc, result, foreignBook }) {
  const count = (kind) => result.suggestions.filter(s => s.kind === kind).length;
  return {
    suggestions: result.suggestions.length,
    replace: count('replace'), insert: count('insert_after'), delete: count('delete_block'),
    comments: result.comments.length,
    replies: result.replies.length,
    unmatched: result.unmatched,
    report: result.report,
    pages: new Set([...result.suggestions, ...result.comments].map(x => x.pageId).filter(Boolean)).size,
    authors: [...new Set([...result.suggestions, ...result.comments].map(x => x.author).filter(Boolean))],
    exportedAt: doc.origin.exportedAt || null,
    foreignBook,
  };
}

async function runWordReviewJob(jobId, { userEmail, bookId, filename }) {
  const log = makeJobLogger(jobId);
  try {
    const entry = reviewBuffers.get(jobId);
    if (!entry) throw i18nError('job.error.importBufferMissing');
    setContext({ book: bookId });
    updateJob(jobId, { progress: 10, statusText: 'job.word-review.parsing' });
    const analysed = await analyse(entry.buffer, bookId, userEmail);
    const { result } = analysed;
    updateJob(jobId, { progress: 70, statusText: 'job.word-review.saving' });
    const created = reviewImports.createImport({
      bookId, createdBy: userEmail, filename,
      suggestions: result.suggestions, comments: result.comments, replies: result.replies,
      unmatched: result.unmatched, report: result.report,
    });
    const sum = summary(analysed);
    log.info(`Word-Rücklauf «${filename}»: ${sum.suggestions} Vorschläge (${sum.replace} ersetzen, ${sum.insert} einfügen, ${sum.delete} löschen), ${sum.comments} Kommentare, ${sum.replies} Antworten an bestehende Fäden, ${sum.unmatched} nicht zuordenbar, ${sum.pages} Abschnitte, Autoren: ${sum.authors.join(', ') || '—'}`);
    emitBookMeta(bookId, 'comments');
    completeJob(jobId, { importId: created.importId, ...sum });
  } catch (e) {
    log.error(`Word-Rücklauf fehlgeschlagen: ${e.message}`);
    failJob(jobId, e);
  } finally {
    reviewBuffers.delete(jobId);
  }
}

const rawDocBody = express.raw({
  type: ['application/octet-stream', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  limit: MAX_DOC_BYTES + 1,
});

// Vorprüfung vor dem Body-Parser: Login, Buch-Rolle, Dateiname. Bis zu 50 MB
// liest der Server erst, wenn feststeht, dass der Aufrufer einlesen darf.
function guardRequest(req, res, next) {
  const userEmail = sessionEmail(req);
  if (!userEmail) return res.status(401).json({ error_code: 'NOT_LOGGED_IN' });
  const bookId = toIntId(req.query?.book_id);
  if (!bookId) return res.status(400).json({ error_code: 'BOOK_ID_REQUIRED' });
  setContext({ book: bookId });
  if (!guardBook(req, res, bookId, MIN_ROLE)) return;
  const filename = String(req.query?.filename || '').trim().slice(0, FILENAME_MAX);
  if (!/\.docx$/i.test(filename)) return res.status(400).json({ error_code: 'UNSUPPORTED_EXT' });
  req.wordReview = { userEmail, bookId, filename };
  next();
}

// Nach dem Body-Parser: Datei vorhanden und innerhalb des Deckels.
function checkBody(req, res, next) {
  if (!req.body || !Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error_code: 'EMPTY_BODY' });
  if (req.body.length > MAX_DOC_BYTES) return res.status(413).json({ error_code: 'DOCUMENT_TOO_LARGE' });
  next();
}

const upload = [guardRequest, rawDocBody, checkBody];

router.post('/word-review/preview', upload, async (req, res) => {
  const g = req.wordReview;
  try {
    res.json(summary(await analyse(req.body, g.bookId, g.userEmail)));
  } catch (e) {
    if (e.error_code) return res.status(e.error_code === 'DOCUMENT_TOO_LARGE' ? 413 : 422).json({ error_code: e.error_code });
    logger.warn(`word-review preview fail: ${e.message}`);
    res.status(422).json({ error_code: 'PARSE_FAILED' });
  }
});

router.post('/word-review', upload, (req, res) => {
  const g = req.wordReview;
  const existing = findActiveJobId('word-review', g.bookId, g.userEmail);
  if (existing) return res.json({ jobId: existing, deduplicated: true });
  const admission = reviewBuffers.admissionError(g.userEmail, req.body.length);
  if (admission) return res.status(429).json({ error_code: admission });
  const jobId = createJob('word-review', g.bookId, g.userEmail, 'job.label.wordReviewFile', { name: g.filename });
  reviewBuffers.put(jobId, { buffer: req.body, userEmail: g.userEmail, filename: g.filename });
  enqueueJob(jobId, () => runWordReviewJob(jobId, g));
  res.status(202).json({ jobId });
});

module.exports = { wordReviewRouter: router, runWordReviewJob, reviewBuffers };
