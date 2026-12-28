'use strict';
// Einreichungs-Paket (Karte «Einreichungen» → Aktionsmenü «Unterlagen als ZIP»):
// die an einer Einreichung angekreuzten Unterlagen als Word-Dateien in einem
// ZIP — Anschreiben, Exposé, Synopse, Leseprobe (nach der Vorgabe des
// Empfängers), Manuskript, Vita. Text aus der eingefrorenen Fassung der
// Einreichung oder im aktuellen Stand (`text`: 'snapshot' | 'live'); ohne Fassung
// immer live. Kein KI-Call: es wird nur gesetzt, was schon da ist;
// was fehlt (kein Brief, kein Exposé, keine Vita), nennt das Ergebnis.
// Doku: docs/einreichungen.md#unterlagen-paket.

const express = require('express');
const JSZip = require('jszip');
const {
  jobs, updateJob, completeJob, failJob, makeJobLogger, jobAbortControllers, emptyScopeError, i18nError, jsonBody,
} = require('./shared');
const { startBookJob } = require('./shared/start-job');
const { renderBookDocx } = require('./shared/docx-render');
const { getSubmission, MATERIALS } = require('../../db/book-submissions');
const { getCoverLetter } = require('../../db/submission-cover-letter');
const { latestExpose } = require('../../db/expose');
const { listProfiles } = require('../../db/docx-export');
const { getMeta: getPublication } = require('../../db/book-publication');
const { getBookSettings } = require('../../db/schema');
const { bookContact } = require('../../lib/book-contact');
const contentStore = require('../../lib/content-store');
const { defaultConfig } = require('../../lib/docx-export-defaults');
const { buildCoverLetterDocx } = require('../../lib/cover-letter-docx');
const { exposeDocxForBook, synopsisDocxForBook } = require('../../lib/expose-docx-book');
const { proseDocx, paragraphsHtml } = require('../../lib/expose-docx');
const { escapeUtil } = require('../../lib/esm-bridge');
const { tServer } = require('../../lib/i18n-server');
const { slugify } = require('../../lib/slug');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');

const submissionPackageRouter = express.Router();

// Ohne Vorgabe des Empfängers: die übliche Leseprobe deutschsprachiger Verlage.
const DEFAULT_LESEPROBE = Object.freeze({ unit: 'normseiten', n: 30 });
// Text von Manuskript und Leseprobe: die festgehaltene Fassung oder der aktuelle
// Stand (Nachreichen nach «mehr angefordert»).
const TEXT_CHOICES = ['snapshot', 'live'];
const ZIP_MIME = 'application/zip';

// jobId → { buffer, filename, timer } — wie beim Word-Export im RAM, bis zum
// ersten Download zwei Stunden, danach kurz.
const results = new Map();
const RESULT_TTL_MS = 2 * 60 * 60 * 1000;
const AFTER_DOWNLOAD_TTL_MS = 10 * 60 * 1000;
function _expireIn(jobId, ms) {
  const r = results.get(jobId);
  if (!r) return;
  if (r.timer) clearTimeout(r.timer);
  r.timer = setTimeout(() => results.delete(jobId), ms);
  r.timer.unref?.();
}

/** Word-Profil für Leseprobe und Manuskript: Standardprofil des Kontos, sonst
 *  das erste, sonst die Manuskript-Vorgabe (lib/docx-export-defaults.js). */
function _docxConfig(bookId, userEmail) {
  const list = listProfiles(bookId, userEmail);
  const p = list.find(x => x.is_default) || list[0];
  return { config: p?.config || defaultConfig(), profileName: p?.name || null };
}

async function runSubmissionPackageJob(jobId, { bookId, submissionId, userEmail, text = 'snapshot' }) {
  const log = makeJobLogger(jobId);
  const ctrl = jobAbortControllers.get(jobId);
  const aborted = () => { if (ctrl?.signal.aborted) throw new Error('job.cancelled'); };
  try {
    updateJob(jobId, { progress: 5, statusText: 'job.phase.loadBook' });
    const sub = getSubmission(bookId, submissionId);
    if (!sub) throw i18nError('job.error.submissionNotFound');
    const snapshotId = text === 'live' ? null : (sub.snapshot_id || null);
    const book = await contentStore.loadBook(bookId);
    const settings = getBookSettings(bookId, userEmail);
    const locale = settings?.language || 'de';
    const pub = getPublication(bookId);
    const slug = slugify(book.name) || 'buch';
    const ctx = { session: { user: { email: userEmail } } };
    const run = latestExpose(bookId, userEmail);
    const want = MATERIALS.filter(m => sub.materials.includes(m));

    const zip = new JSZip();
    const included = [];
    const missing = [];
    const add = (item, name, buffer) => { zip.file(`${slug}-${name}.docx`, buffer); included.push(item); };
    let leseprobe = null;
    let profileName = null;

    for (const [i, item] of want.entries()) {
      aborted();
      updateJob(jobId, { progress: 10 + Math.round((i / want.length) * 80), statusText: `job.phase.package.${item}` });
      if (item === 'anschreiben') {
        const letter = getCoverLetter(bookId, submissionId);
        if (!letter) { missing.push({ item, reason: 'noLetter' }); continue; }
        const { buffer } = await buildCoverLetterDocx({ text: letter, locale, author: pub.author_name || '', contact: bookContact(bookId) });
        add(item, 'anschreiben', buffer);
      } else if (item === 'expose') {
        if (!run) { missing.push({ item, reason: 'noExpose' }); continue; }
        add(item, 'expose', (await exposeDocxForBook({ bookId, email: userEmail, run, ctx })).buffer);
      } else if (item === 'synopsis') {
        if (!run) { missing.push({ item, reason: 'noExpose' }); continue; }
        const doc = await synopsisDocxForBook({ bookId, email: userEmail, run, ctx });
        if (!doc) { missing.push({ item, reason: 'noSynopsis' }); continue; }
        add(item, 'synopse', doc.buffer);
      } else if (item === 'leseprobe' || item === 'manuskript') {
        const cfg = _docxConfig(bookId, userEmail);
        profileName = cfg.profileName;
        const lp = item === 'leseprobe' ? (sub.leseprobe || DEFAULT_LESEPROBE) : null;
        const { buffer, bundle } = await renderBookDocx({
          scope: 'book', entityId: bookId, config: cfg.config, userEmail, snapshotId, leseprobe: lp, signal: ctrl?.signal || null,
        });
        if (lp) leseprobe = { ...lp, default: !sub.leseprobe, pages: bundle.leseprobe?.pages ?? null, chars: bundle.leseprobe?.chars ?? null };
        add(item, item, buffer);
      } else if (item === 'vita') {
        if (!String(pub.author_bio || '').trim()) { missing.push({ item, reason: 'noVita' }); continue; }
        const { escHtml } = await escapeUtil();
        const { buffer } = await proseDocx({
          title: tServer('publication.authorBio', locale), html: paragraphsHtml(escHtml, pub.author_bio), locale, author: pub.author_name || '',
        });
        add(item, 'vita', buffer);
      }
    }
    aborted();
    if (!included.length) throw i18nError('job.error.packageEmpty');

    updateJob(jobId, { progress: 95, statusText: 'job.phase.package.zip' });
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const filename = `${[slug, 'einreichung', slugify(sub.recipient)].filter(Boolean).join('-')}.zip`;
    results.set(jobId, { buffer, filename, timer: null });
    _expireIn(jobId, RESULT_TTL_MS);

    const lpLog = leseprobe ? `, Leseprobe ${leseprobe.n} ${leseprobe.unit}${leseprobe.default ? ' (Vorgabe)' : ''} → ${leseprobe.pages} Abschnitt(e)` : '';
    log.info(`Einreichungs-Paket für «${sub.recipient}» (Einreichung ${submissionId}): ${included.join(', ')}`
      + `${missing.length ? `; fehlt: ${missing.map(m => `${m.item}=${m.reason}`).join(', ')}` : ''}${lpLog}`
      + `${snapshotId ? `, Fassung ${snapshotId}` : ', Live-Text'} (${Math.round(buffer.length / 1024)} KB)`);
    completeJob(jobId, {
      ready: true, size: buffer.length, filename, included, missing, leseprobe,
      snapshotId, hasSnapshot: !!sub.snapshot_id, profileName,
    }, null, `«${book.name}» → ${sub.recipient}`);
  } catch (e) {
    if (e?.name === 'AbortError' || e?.message === 'job.cancelled') { failJob(jobId, e); return; }
    const empty = emptyScopeError(e);
    if (empty) { failJob(jobId, empty); return; }
    log.error(`submission-package job ${jobId}: ${e.message}`);
    failJob(jobId, e);
  }
}

// POST /jobs/submission-package { book_id, submission_id, text? } — ab viewer, wie
// Word-Export und Anschreiben-Download: wer die Einreichung sieht, darf ihre
// Unterlagen herunterladen. Das Exposé ist das eigene des Kontos.
submissionPackageRouter.post('/submission-package', jsonBody, (req, res) => {
  const submissionId = toIntId(req.body?.submission_id);
  if (!submissionId) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'submission_id' } });
  const text = req.body?.text ?? 'snapshot';
  if (!TEXT_CHOICES.includes(text)) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'text' } });
  startBookJob(req, res, {
    type: 'submission-package', minRole: 'viewer', label: 'job.label.submissionPackage',
    dedupId: (bookId) => `${bookId}:${submissionId}:${text}`,
    precheck: (bookId) => {
      const sub = getSubmission(bookId, submissionId);
      if (!sub) return { status: 404, error_code: 'SUBMISSION_NOT_FOUND' };
      if (!sub.materials.length) return 'SUBMISSION_NO_MATERIALS';
      return null;
    },
    run: (jobId, { bookId, userEmail }) => runSubmissionPackageJob(jobId, { bookId, submissionId, userEmail, text }),
  });
});

submissionPackageRouter.get('/submission-package/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  if (job.userEmail !== sessionEmail(req)) return res.status(403).json({ error_code: 'FORBIDDEN' });
  // Buchzugriff kann seit dem Lauf entzogen worden sein.
  const jobBookId = toIntId(job.bookId);
  if (jobBookId && !guardBook(req, res, jobBookId, 'viewer')) return;
  if (job.status !== 'done') return res.status(409).json({ error_code: 'JOB_NOT_READY', params: { status: job.status } });
  const r = results.get(req.params.id);
  if (!r) return res.status(410).json({ error_code: 'RESULT_EXPIRED' });
  res.setHeader('Content-Type', ZIP_MIME);
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.setHeader('Content-Length', r.buffer.length);
  res.end(r.buffer);
  _expireIn(req.params.id, AFTER_DOWNLOAD_TTL_MS);
});

module.exports = { submissionPackageRouter, runSubmissionPackageJob, DEFAULT_LESEPROBE };
