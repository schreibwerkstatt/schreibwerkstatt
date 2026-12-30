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
  createJob, enqueueJob, findActiveJobId, isJobActive, jobAbortSignal,
} = require('./shared');
const contentStore = require('../../lib/content-store');
const { readReviewDocx } = require('../../lib/docx-review/parse');
const { deriveReview } = require('../../lib/docx-review/derive');
const { blocksFromPages } = require('../../lib/docx-review/blocks');
const reviewImports = require('../../db/review-imports');
const shareLinks = require('../../db/share-links');
const { getOwnerEmail } = require('../../db/book-access');
const { setContext } = require('../../lib/log-context');
const { sessionEmail, requireBook } = require('../../lib/acl');
const { emitBookMeta } = require('../../lib/book-events');
const { ZipLimitError } = require('../../lib/zip-limits');
const { runTask } = require('../../lib/worker-task');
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

// Vorschau-Plätze: der Request wartet auf die Vorschau (parse + derive auf dem
// ganzen Buch, gerechnet im Worker). Je User höchstens eine gleichzeitig, insgesamt wenige —
// dieselbe Admission wie reviewBuffers für den Job, nur ohne Ablage.
const MAX_PREVIEWS_PER_USER = 1;
const MAX_PREVIEWS_TOTAL = 4;
const previewSlots = {
  active: new Map(),
  total() { let n = 0; for (const v of this.active.values()) n += v; return n; },
  admissionError(email) {
    if ((this.active.get(email) || 0) >= MAX_PREVIEWS_PER_USER) return 'PREVIEW_PENDING';
    if (this.total() >= MAX_PREVIEWS_TOTAL) return 'IMPORT_CAPACITY';
    return null;
  },
  /** Platz belegen; liefert die Freigabe (einmalig wirksam). */
  acquire(email) {
    this.active.set(email, (this.active.get(email) || 0) + 1);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const n = (this.active.get(email) || 1) - 1;
      if (n > 0) this.active.set(email, n); else this.active.delete(email);
    };
  },
};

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
// Verglichen wird gegen ALLE Fäden des Buchs (auch fremde Links/Importe).
//
// Fäden: Kommentare und die Begründung (`body`) eines Vorschlags samt Antworten
// (auch ohne Begründung) — der Export gibt sie als Word-Kommentar an der Änderung
// mit, zurück kommen sie mit demselben Text am selben Block. Neue Word-Antworten hängt derive.js an den
// Faden, aber nur, wenn der Importeur ihn in seiner Leiste sieht (`visible`:
// Buch-Owner alle, sonst eigene Links und Importe — wie
// routes/share/api.js#_commentAccess); sonst meldet der Bericht sie.
function existingOf(userEmail, bookId) {
  const rows = shareLinks.listCommentsByOwnerBook(userEmail, bookId, { allLinks: true });
  const isOwner = getOwnerEmail(bookId) === userEmail;
  const repliesOf = new Map();
  for (const r of rows) {
    if (!r.parent_id) continue;
    if (!repliesOf.has(r.parent_id)) repliesOf.set(r.parent_id, []);
    repliesOf.get(r.parent_id).push(r.body);
  }
  const roots = rows.filter(r => !r.parent_id);
  return {
    suggestions: roots.filter(r => r.suggestion_text != null)
      .map(r => ({ bid: r.anchor_bid, quote: r.anchor_quote, text: r.suggestion_text, kind: r.suggestion_kind || 'replace' })),
    comments: roots.filter(r => r.suggestion_text == null || String(r.body || '').trim() || repliesOf.has(r.id))
      .map(r => ({ id: r.id, bid: r.anchor_bid, quote: r.anchor_quote, body: r.body, replies: repliesOf.get(r.id) || [], visible: isOwner || !!r.link_mine })),
  };
}

/** Datei lesen und gegen das Buch abgleichen, Aufgabe `wordReview`
 *  (lib/worker-task/tasks.js): parst Dokument und ganzes Buch. */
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
  return { doc: { origin: doc.origin }, result, foreignBook };
}

function summary({ doc, result, foreignBook }) {
  const count = (kind) => result.suggestions.filter(s => s.kind === kind).length;
  return {
    suggestions: result.suggestions.length,
    replace: count('replace'), insert: count('insert_after') + count('insert_before'), delete: count('delete_block'),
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

/** Bericht je Art, fürs Log. */
function reportCounts(report) {
  const n = {};
  for (const r of report || []) n[r.kind] = (n[r.kind] || 0) + (r.count || 1);
  return Object.entries(n).map(([k, v]) => `${k} ${v}`).join(', ') || '—';
}

async function runWordReviewJob(jobId, { userEmail, bookId, filename }) {
  const log = makeJobLogger(jobId);
  try {
    const entry = reviewBuffers.get(jobId);
    if (!entry) throw i18nError('job.error.importBufferMissing');
    setContext({ book: bookId });
    updateJob(jobId, { progress: 10, statusText: 'job.word-review.parsing' });
    const analysed = await runTask('wordReview', [entry.buffer, bookId, userEmail], { signal: jobAbortSignal(jobId) });
    const { result } = analysed;
    updateJob(jobId, { progress: 70, statusText: 'job.word-review.saving' });
    const created = reviewImports.createImport({
      bookId, createdBy: userEmail, filename,
      suggestions: result.suggestions, comments: result.comments, replies: result.replies,
      unmatched: result.unmatched, report: result.report,
    });
    const sum = { ...summary(analysed), comments: created.comments, replies: created.replies, unmatched: created.unmatched, report: created.report };
    if (created.orphaned) log.warn(`Word-Rücklauf «${filename}»: ${created.orphaned} Faden/Fäden seit dem Abgleich gelöscht, Antworten als eigene Kommentare angelegt`);
    log.info(`Word-Rücklauf «${filename}»: ${sum.suggestions} Vorschläge (${sum.replace} ersetzen, ${sum.insert} einfügen, ${sum.delete} löschen), ${sum.comments} Kommentare, ${sum.replies} Antworten an bestehende Fäden, ${sum.unmatched} nicht zuordenbar, ${sum.pages} Abschnitte, Autoren: ${sum.authors.join(', ') || '—'}; Bericht: ${reportCounts(sum.report)}`);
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
  const bookId = requireBook(req, res, req.query?.book_id, MIN_ROLE);
  if (!bookId) return;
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
  const admission = previewSlots.admissionError(g.userEmail);
  if (admission) return res.status(429).json({ error_code: admission });
  const release = previewSlots.acquire(g.userEmail);
  try {
    res.json(summary(await runTask('wordReview', [req.body, g.bookId, g.userEmail])));
  } catch (e) {
    if (e.error_code) return res.status(e.error_code === 'DOCUMENT_TOO_LARGE' ? 413 : 422).json({ error_code: e.error_code });
    logger.warn(`word-review preview fail: ${e.message}`);
    res.status(422).json({ error_code: 'PARSE_FAILED' });
  } finally {
    release();
  }
});

router.post('/word-review', upload, (req, res) => {
  const g = req.wordReview;
  // Läuft schon ein Rücklauf desselben Users für dieses Buch, ist das eine
  // andere Datei (oder dieselbe noch einmal): kein Andocken an dessen Job — die
  // Karte zeigte sonst das Ergebnis der falschen Datei. Die Karte meldet es.
  if (findActiveJobId('word-review', g.bookId, g.userEmail)) return res.status(409).json({ error_code: 'WORD_REVIEW_RUNNING' });
  const admission = reviewBuffers.admissionError(g.userEmail, req.body.length);
  if (admission) return res.status(429).json({ error_code: admission });
  const jobId = createJob('word-review', g.bookId, g.userEmail, 'job.label.wordReviewFile', { name: g.filename });
  reviewBuffers.put(jobId, { buffer: req.body, userEmail: g.userEmail, filename: g.filename });
  enqueueJob(jobId, () => runWordReviewJob(jobId, g));
  res.status(202).json({ jobId });
});

module.exports = { wordReviewRouter: router, runWordReviewJob, analyse, reviewBuffers, previewSlots };
