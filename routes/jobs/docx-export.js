'use strict';
// Custom-Word-Export-Job. Laedt via lib/load-contents (Buch/Kapitel/Seite),
// zieht das gewaehlte Profil (docx_export_profile) + die buch-weiten
// Publikations-Metadaten (book_publication: Titelei/Bio) und rendert via
// lib/export-builders/docx (programmatische docx-Lib). Buffer in In-Memory-
// Result-Store (JSON-Job-Result darf keinen MB-Buffer tragen) → Stream-Endpoint.
//
// Kein KI-Call. Pendant zum EPUB-Job; der Sync-Pfad /export/:scope/:id/docx
// (+ docx-normseite) bleibt als Schnellpfad ueber Built-in-Presets.

const express = require('express');
const {
  jobs, createJob, enqueueJob, jobAbortControllers,
  updateJob, completeJob, failJob, makeJobLogger,
  findActiveJobId, i18nError, emptyScopeError, jsonBody,
} = require('./shared');
const { resolveExportBookId } = require('./shared/export-scope');
const { renderBookDocx } = require('./shared/docx-render');
const { getProfile } = require('../../db/docx-export');
const { getSnapshotMeta } = require('../../db/book-snapshots');
const { DOCX_MIME } = require('../../lib/export-builders/docx');
const { buildExportFilename } = require('../../lib/filenames');
const { resolveSlug } = require('../../lib/export-builders/shared');
const { toIntId } = require('../../lib/validate');
const { parseLeseprobe } = require('../../lib/leseprobe');
const { guardBook, sessionEmail, resolveBookRole } = require('../../lib/acl');
const { hasMinRole } = require('../../db/book-access');
const { SHARE_CREATE_MIN_ROLE } = require('../../db/share-links');

const router = express.Router();
const VALID_SCOPES = new Set(['book', 'chapter', 'page']);

// jobId → { buffer, mime, filename, timer, expiresAt }
// Der Puffer liegt im RAM (bei Buechern mit Bildern einige MB). Bis zum ersten
// Download zwei Stunden, danach nur noch kurz — ein zweiter Klick (Download
// abgebrochen, zweites Fenster) soll noch gehen, der Puffer aber nicht stundenlang
// liegen bleiben.
const docxResults = new Map();
const RESULT_TTL_MS = 2 * 60 * 60 * 1000;
const AFTER_DOWNLOAD_TTL_MS = 10 * 60 * 1000;
function _scheduleResultCleanup(jobId, ms = RESULT_TTL_MS) {
  const r = docxResults.get(jobId);
  if (!r) return;
  const expiresAt = Date.now() + ms;
  // Nur verkuerzen, nie verlaengern.
  if (r.timer && r.expiresAt <= expiresAt) return;
  if (r.timer) clearTimeout(r.timer);
  r.timer = setTimeout(() => docxResults.delete(jobId), ms);
  r.timer.unref?.();
  r.expiresAt = expiresAt;
}

async function runDocxExportJob(jobId, { scope, entityId, profileId, includeSubchapters, snapshotId = null, leseprobe = null, review = null, userEmail }) {
  const log = makeJobLogger(jobId);
  const ctrl = jobAbortControllers.get(jobId);
  try {
    updateJob(jobId, { progress: 5, statusText: 'job.phase.loadProfile' });
    const profile = getProfile(profileId);
    if (!profile) throw i18nError('job.error.profileNotFound');
    if (profile.user_email !== userEmail) throw i18nError('job.error.forbidden');

    updateJob(jobId, { progress: 20, statusText: 'job.phase.loadBook' });
    // snapshotId gesetzt → Bundle aus dem selbsttragenden Fassungs-Stand bauen
    // (scope ist dann immer 'book', entityId = bookId). Titelei kommt weiter
    // buch-weit aus book_publication. Sonst Live-Buchinhalt.
    // leseprobe gesetzt → nur der Buchanfang (lib/leseprobe.js), gerendert wie
    // ein Teil-Export: ohne Verzeichnisse, Titelei-Bausteine und Anhang.
    if (ctrl?.signal.aborted) throw new Error('job.cancelled');
    updateJob(jobId, { progress: 50, statusText: 'job.phase.renderDocx' });
    const { buffer, bundle, opts } = await renderBookDocx({
      scope, entityId, config: profile.config, userEmail, includeSubchapters, snapshotId, leseprobe, review,
      signal: ctrl?.signal || null,
    });

    if (ctrl?.signal.aborted) throw new Error('job.cancelled');

    const filename = buildExportFilename({ prefix: leseprobe ? 'leseprobe' : scope, slug: resolveSlug(bundle), ext: 'docx', date: new Date() });
    const lp = bundle.leseprobe;
    const lpDetail = lp ? `, leseprobe=${lp.n} ${lp.unit} → ${lp.pages} Abschnitt(e), ${lp.chars} Zeichen` : '';
    docxResults.set(jobId, { buffer, mime: DOCX_MIME, filename });
    _scheduleResultCleanup(jobId);

    // Exportiert vs. übersprungen (lib/export-builders/docx-review.js#finish):
    // offene Fäden an Blöcken, die Word nicht markieren kann, fallen nicht still weg.
    const rs = opts.reviewStats;
    const rv = rs ? `, Änderungen=${rs.suggestions} Vorschläge + ${rs.comments} Kommentare exportiert, ${rs.skipped} übersprungen (von ${opts.reviewThreads.length} offenen Fäden des Buchs)` : '';
    log.info(`Word-Dokument generiert «${filename}» (${Math.round(buffer.length / 1024)} KB, scope=${scope}${snapshotId ? `, fassungId=${snapshotId}` : ''}${lpDetail}${rv}, profile=${profile.name})`);
    completeJob(jobId, {
      ready: true, size: buffer.length, mime: DOCX_MIME, filename, scope, profileName: profile.name,
      ...(lp ? { leseprobe: { unit: lp.unit, n: lp.n, pages: lp.pages, chars: lp.chars } } : {}),
      ...(rs ? { review: { suggestions: rs.suggestions, comments: rs.comments, skipped: rs.skipped } } : {}),
    });
  } catch (e) {
    if (e?.name === 'AbortError' || e?.message === 'job.cancelled') { failJob(jobId, e); return; }
    const empty = emptyScopeError(e);
    if (empty) { failJob(jobId, empty); return; }
    log.error(`docx-export job ${jobId}: ${e.message}`);
    failJob(jobId, e);
  }
}

router.post('/docx-export', jsonBody, async (req, res) => {
  const userEmail = sessionEmail(req);

  // Fassungs-Export: snapshotId gesetzt → immer ganzes Buch.
  const snapshotId = toIntId(req.body?.snapshot_id || req.body?.snapshotId);

  const rawScope = snapshotId ? 'book' : String(req.body?.scope || 'book').toLowerCase();
  const scope = VALID_SCOPES.has(rawScope) ? rawScope : null;
  if (!scope) return res.status(400).json({ error_code: 'BAD_SCOPE' });

  const entityId = toIntId(req.body?.entityId ?? req.body?.entity_id ?? req.body?.book_id ?? req.body?.bookId);
  const profileId = toIntId(req.body?.profile_id || req.body?.profileId);
  if (!entityId || !profileId) return res.status(400).json({ error_code: 'ENTITY_OR_PROFILE_REQUIRED' });
  const includeSubchapters = scope === 'chapter' && (req.body?.include_subchapters === true || req.body?.includeSubchapters === true);
  // Leseprobe ({ unit: 'chapters'|'normseiten', n }) nur auf das ganze Buch.
  const leseprobe = parseLeseprobe(req.body?.leseprobe);
  if (leseprobe === undefined || (leseprobe && scope !== 'book')) return res.status(400).json({ error_code: 'INVALID_VALUE', params: { field: 'leseprobe' } });

  // Buch-ID + Buch-ACL vor jeder Bestandsfrage (Profil, Fassung).
  const bookId = await resolveExportBookId(req, res, scope, entityId);
  if (!bookId) return;

  const profile = getProfile(profileId);
  if (!profile) return res.status(404).json({ error_code: 'PROFILE_NOT_FOUND' });
  if (profile.user_email !== userEmail) return res.status(403).json({ error_code: 'FORBIDDEN' });

  // Fassung muss existieren (entityId ist bei snapshotId immer die bookId).
  if (snapshotId && !getSnapshotMeta(entityId, snapshotId)) {
    return res.status(404).json({ error_code: 'SNAPSHOT_NOT_FOUND' });
  }

  // Mit Änderungsverfolgung nur auf dem Live-Text (eine Fassung trägt andere
  // Stellen) und nur, wer die Kommentare in den Leisten sieht.
  const role = resolveBookRole(req, bookId);
  const review = req.body?.include_review === true && !snapshotId && hasMinRole(role, SHARE_CREATE_MIN_ROLE)
    ? { allLinks: role === 'owner' } : null;
  const dedupId = `${scope}:${entityId}:${profileId}${includeSubchapters ? ':sub' : ''}${snapshotId ? `:snap${snapshotId}` : ''}${leseprobe ? `:lp-${leseprobe.unit}-${leseprobe.n}` : ''}${review ? ':rv' : ''}`;
  const existing = findActiveJobId('docx-export', dedupId, userEmail);
  if (existing) return res.json({ jobId: existing, existing: true });

  const jobId = createJob('docx-export', bookId, userEmail, 'job.label.docxExport', { profile: profile.name }, dedupId);
  enqueueJob(jobId, () => runDocxExportJob(jobId, { scope, entityId, profileId, includeSubchapters, snapshotId, leseprobe, review, userEmail }));
  res.status(202).json({ jobId });
});

router.get('/docx-export/:id/file', (req, res) => {
  const userEmail = sessionEmail(req);
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  if (job.userEmail !== userEmail) return res.status(403).json({ error_code: 'FORBIDDEN' });
  // Buchzugriff kann seit dem Export entzogen worden sein.
  const jobBookId = toIntId(job.bookId);
  if (jobBookId && !guardBook(req, res, jobBookId, 'viewer')) return;
  if (job.status !== 'done') return res.status(409).json({ error_code: 'JOB_NOT_READY', params: { status: job.status } });
  const r = docxResults.get(req.params.id);
  if (!r) return res.status(410).json({ error_code: 'RESULT_EXPIRED' });

  res.setHeader('Content-Type', r.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${r.filename}"`);
  res.setHeader('Content-Length', r.buffer.length);
  res.end(r.buffer);
  _scheduleResultCleanup(req.params.id, AFTER_DOWNLOAD_TTL_MS);
});

module.exports = { docxExportRouter: router, runDocxExportJob };
