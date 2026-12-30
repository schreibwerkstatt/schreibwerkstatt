'use strict';
// EPUB-Export-Job. Laedt via lib/load-contents (Buch/Kapitel/Seite), zieht die
// buch-weiten Publikations-Metadaten (book_publication: Cover/Titelei/Bio) und
// rendert via lib/export-builders/epub. Buffer in In-Memory-Result-Store
// (JSON-Job-Result darf keinen MB-Buffer tragen) → Stream-Endpoint.
//
// Kein KI-Call. Job-Pfad (statt Sync) fuer Progress + Robustheit bei vielen
// Remote-Bildern. Generische Sync-Route /export bleibt als Schnellpfad.

const express = require('express');
const {
  jobs, createJob, enqueueJob, jobAbortControllers,
  updateJob, completeJob, failJob, makeJobLogger,
  findActiveJobId, i18nError, emptyScopeError, jsonBody,
} = require('./shared');
const { resolveExportBookId, loadExportBundle } = require('./shared/export-scope');
const { publicUrl } = require('../../lib/public-url');
const { getSnapshotMeta } = require('../../db/book-snapshots');
const { buildExportMeta } = require('../../lib/export-send');
const { citationsFromGroups, pageIdsFromGroups } = require('../../lib/bibliography');
const { runTask } = require('../../lib/worker-task');
const { validateEpub } = require('../../lib/epubcheck-validate');
const { buildExportFilename } = require('../../lib/filenames');
const { resolveSlug } = require('../../lib/export-builders/shared');
const { toIntId } = require('../../lib/validate');
const { guardBook, sessionEmail } = require('../../lib/acl');

const router = express.Router();
const VALID_SCOPES = new Set(['book', 'chapter', 'page']);

// jobId → { buffer, mime, filename }
const epubResults = new Map();
const RESULT_TTL_MS = 2 * 60 * 60 * 1000;
function _scheduleResultCleanup(jobId) {
  const t = setTimeout(() => epubResults.delete(jobId), RESULT_TTL_MS);
  t.unref?.();
}

async function runEpubExportJob(jobId, { scope, entityId, includeSubchapters, snapshotId = null, userEmail }) {
  const log = makeJobLogger(jobId);
  const ctrl = jobAbortControllers.get(jobId);
  try {
    updateJob(jobId, { progress: 10, statusText: 'job.phase.loadBook' });
    // snapshotId gesetzt → Bundle aus dem selbsttragenden Fassungs-Stand bauen
    // (scope ist dann immer 'book', entityId = bookId). Cover/Titelei kommen dann
    // aus der eingefrorenen Publikation der Fassung (frozenPub), sonst live aus
    // book_publication. Sonst Live-Buchinhalt.
    const { bundle, frozenPub } = await loadExportBundle({ scope, entityId, includeSubchapters: !!includeSubchapters, snapshotId });
    const { book } = bundle;

    if (ctrl?.signal.aborted) throw new Error('job.cancelled');

    updateJob(jobId, { progress: 40, statusText: 'job.phase.renderEpub' });
    // Sprache, Autor, Titelei, Cover und Quellen aus derselben Quelle wie der
    // synchrone Export (lib/export-send.js). `citations`: eine Fassung zaehlt
    // ihre Belege im eigenen HTML, der Fund-Index kennt nur den heutigen Stand.
    // `strict`: ohne Titelei und Cover saehe das EPUB fertig aus — lieber Fehler.
    const opts = await buildExportMeta(book?.id, 'epub', {
      publication: frozenPub,
      pageIds: scope === 'book' ? null : pageIdsFromGroups(bundle.groups),
      citations: snapshotId ? await citationsFromGroups(bundle.groups) : null,
      userEmail,
      strict: true,
    });
    // Provenienz-Nachweis im OPF: Instanz-Domain (wo) + exportierender User (wer).
    opts.instanceUrl = publicUrl();
    opts.exportedBy = userEmail || '';

    const buffer = await runTask('buildEpub', [bundle, opts], { signal: ctrl?.signal || null });

    if (ctrl?.signal.aborted) throw new Error('job.cancelled');

    // EPUBCheck-Validierung (non-fatal, Pendant zu veraPDF beim PDF-Export):
    // fehlt das Binary, wird übersprungen; meldet es Fehler, liefern wir das
    // EPUB trotzdem aus und zeigen eine Warnung im Job-Result.
    updateJob(jobId, { progress: 80, statusText: 'job.phase.validateEpub' });
    let validation = { available: false };
    try {
      validation = await validateEpub(buffer);
    } catch (e) {
      log.warn(`EPUB validation threw (${e.message}); ignoring`);
      validation = { available: false, reason: 'validator-error' };
    }
    if (validation.available && !validation.passed) {
      log.warn(`epubcheck flagged EPUB as non-compliant (errors=${validation.errors}, fatals=${validation.fatals}, job=${jobId})`);
      // Einzelmeldungen mitloggen, damit man ohne lokales Reproduzieren sieht,
      // welche Regeln greifen. Nur ERROR/FATAL, gedeckelt gegen Log-Flut.
      const blocking = (validation.items || []).filter((m) => m.severity === 'ERROR' || m.severity === 'FATAL');
      const LOG_CAP = 20;
      for (const m of blocking.slice(0, LOG_CAP)) {
        const where = m.path ? `${m.path}${m.line ? `:${m.line}${m.column ? `:${m.column}` : ''}` : ''}` : '?';
        log.warn(`  epubcheck ${m.severity} ${m.id || '?'} @ ${where} — ${m.message}`);
      }
      if (blocking.length > LOG_CAP) {
        log.warn(`  … ${blocking.length - LOG_CAP} weitere epubcheck-Meldungen (gekürzt)`);
      }
    }

    if (ctrl?.signal.aborted) throw new Error('job.cancelled');

    const filename = buildExportFilename({ prefix: scope, slug: resolveSlug(bundle), ext: 'epub', date: new Date() });
    epubResults.set(jobId, { buffer, mime: 'application/epub+zip', filename });
    _scheduleResultCleanup(jobId);

    const checkLog = validation.available
      ? (validation.passed ? 'epubcheck=pass' : `epubcheck=fail(${validation.errors}E/${validation.fatals}F)`)
      : 'epubcheck=skipped';
    log.info(`EPUB generiert «${filename}» (${Math.round(buffer.length / 1024)} KB, scope=${scope}${snapshotId ? `, fassungId=${snapshotId}` : ''}, ${checkLog})`);
    completeJob(jobId, {
      ready: true, size: buffer.length, mime: 'application/epub+zip', filename, scope,
      epubcheck: {
        validatorAvailable: !!validation.available,
        passed: validation.available ? !!validation.passed : null,
        errors: validation.errors || 0,
        warnings: validation.warnings || 0,
        fatals: validation.fatals || 0,
        reason: validation.reason || null,
        // Einzelmeldungen für die Frontend-Anzeige; gegen aufgeblähte Job-Results
        // gedeckelt (epubcheck kann bei kaputten Dateien hunderte werfen).
        items: (validation.items || []).slice(0, 50),
      },
    });
  } catch (e) {
    if (e?.name === 'AbortError' || e?.message === 'job.cancelled') { failJob(jobId, e); return; }
    const empty = emptyScopeError(e);
    if (empty) { failJob(jobId, empty); return; }
    log.error(`epub-export job ${jobId}: ${e.message}`);
    failJob(jobId, e);
  }
}

router.post('/epub-export', jsonBody, async (req, res) => {
  const userEmail = sessionEmail(req);

  // Fassungs-Export: snapshotId gesetzt → immer ganzes Buch.
  const snapshotId = toIntId(req.body?.snapshot_id || req.body?.snapshotId);

  const rawScope = snapshotId ? 'book' : String(req.body?.scope || 'book').toLowerCase();
  const scope = VALID_SCOPES.has(rawScope) ? rawScope : null;
  if (!scope) return res.status(400).json({ error_code: 'BAD_SCOPE' });

  const entityId = toIntId(req.body?.entityId ?? req.body?.entity_id ?? req.body?.book_id ?? req.body?.bookId);
  if (!entityId) return res.status(400).json({ error_code: 'ENTITY_REQUIRED' });
  const includeSubchapters = scope === 'chapter' && (req.body?.include_subchapters === true || req.body?.includeSubchapters === true);

  // Buch-ID + Buch-ACL vor jeder Bestandsfrage (Profil, Fassung).
  const bookId = await resolveExportBookId(req, res, scope, entityId);
  if (!bookId) return;

  // Fassung muss existieren (entityId ist bei snapshotId immer die bookId).
  if (snapshotId && !getSnapshotMeta(entityId, snapshotId)) {
    return res.status(404).json({ error_code: 'SNAPSHOT_NOT_FOUND' });
  }

  const dedupId = `${scope}:${entityId}${includeSubchapters ? ':sub' : ''}${snapshotId ? `:snap${snapshotId}` : ''}`;
  const existing = findActiveJobId('epub-export', dedupId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const jobId = createJob('epub-export', bookId, userEmail, 'job.label.epubExport', {}, dedupId);
  enqueueJob(jobId, () => runEpubExportJob(jobId, { scope, entityId, includeSubchapters, snapshotId, userEmail }));
  res.status(202).json({ jobId });
});

router.get('/epub-export/:id/file', (req, res) => {
  const userEmail = sessionEmail(req);
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  if (job.userEmail !== userEmail) return res.status(403).json({ error_code: 'FORBIDDEN' });
  // Buchzugriff kann seit dem Export entzogen worden sein.
  const jobBookId = toIntId(job.bookId);
  if (jobBookId && !guardBook(req, res, jobBookId, 'viewer')) return;
  if (job.status !== 'done') return res.status(409).json({ error_code: 'JOB_NOT_READY', params: { status: job.status } });
  const r = epubResults.get(req.params.id);
  if (!r) return res.status(410).json({ error_code: 'RESULT_EXPIRED' });

  res.setHeader('Content-Type', r.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.setHeader('Content-Length', r.buffer.length);
  res.end(r.buffer);
});

module.exports = { epubExportRouter: router, runEpubExportJob };
