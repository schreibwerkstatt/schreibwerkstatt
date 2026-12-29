'use strict';
const express = require('express');
const { db } = require('../../../db/schema');
const { lastDoneJobRun } = require('../../../db/job-runs');
const { toIntId, inClause } = require('../../../lib/validate');
const { jobs } = require('./state');
const { jobView, queueItems, BOOK_SYSTEM_JOB_TYPES } = require('./serialize');
const { guardBook, sessionEmail, requireBook } = require('../../../lib/acl');
const { setContext } = require('../../../lib/log-context');
const {
  cancelJob, findOccupyingJobId, isJobActive, fmtTok, fmtDuration,
  JOB_TYPE_LABELS, STATS_EXCLUDED_TYPES, NO_AI_JOB_TYPES,
} = require('./jobs');

// ── Shared-Router: Job-Status, Queue, Statistiken ─────────────────────────────
// Diese Routen sind job-typ-übergreifend und müssen NACH allen Feature-Routen gemountet werden,
// weil GET /:id und DELETE /:id als Catch-All wirken.
const sharedRouter = express.Router();

sharedRouter.get('/queue', (req, res) => {
  res.json(queueItems(sessionEmail(req)));
});

sharedRouter.get('/stats', (req, res) => {
  const userEmail = sessionEmail(req);
  const { sql: excludedSql, values: excludedVals } = inClause([...STATS_EXCLUDED_TYPES, ...NO_AI_JOB_TYPES]);
  const bookId = toIntId(req.query.book_id);
  if (bookId) setContext({ book: bookId });
  const bookClause = bookId ? ' AND book_id = ?' : '';
  const params = bookId
    ? [userEmail, bookId, ...excludedVals]
    : [userEmail, ...excludedVals];
  const rows = db.prepare(`
    SELECT
      type,
      SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS count,
      AVG(CASE WHEN status = 'done' AND started_at IS NOT NULL AND ended_at IS NOT NULL
          THEN (julianday(ended_at) - julianday(started_at)) * 86400 ELSE NULL END) AS avgDuration,
      MAX(CASE WHEN status = 'done' THEN ended_at ELSE NULL END) AS lastRun,
      AVG(CASE WHEN status = 'done' THEN tokens_in  ELSE NULL END) AS avgTokensIn,
      AVG(CASE WHEN status = 'done' THEN tokens_out ELSE NULL END) AS avgTokensOut,
      SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errorCount,
      MIN(queued_at) AS firstRun
    FROM job_runs
    WHERE user_email = ?${bookClause} AND type NOT IN ${excludedSql}
    GROUP BY type
    ORDER BY lastRun IS NULL, lastRun DESC
  `).all(...params);

  const result = rows.map(r => ({
    type:         r.type,
    typeLabel:    JOB_TYPE_LABELS[r.type] || r.type,
    count:        r.count || 0,
    errorCount:   r.errorCount || 0,
    // Rohwert neben der Formatform: die Tabelle sortiert nach Sekunden,
    // ein Formatstring ("2 min 5 s") sortiert lexikografisch falsch.
    avgDuration:  r.avgDuration != null ? r.avgDuration : null,
    avgDurationFmt: fmtDuration(r.avgDuration),
    lastRun:      r.lastRun || null,
    // Aeltester noch vorhandener Lauf — job_runs wird nach Frist geloescht.
    firstRun:     r.firstRun || null,
    avgTokensIn:  r.avgTokensIn != null ? Math.round(r.avgTokensIn) : null,
    avgTokensOut: r.avgTokensOut != null ? Math.round(r.avgTokensOut) : null,
    avgTokensFmt: r.avgTokensIn != null
      ? fmtTok(Math.round((r.avgTokensIn || 0) + (r.avgTokensOut || 0)))
      : '—',
  }));
  res.json(result);
});

sharedRouter.get('/last-run', (req, res) => {
  const { type } = req.query;
  const bookId = toIntId(req.query.book_id);
  if (!type || !bookId) return res.status(400).json({ error_code: 'TYPE_BOOKID_REQUIRED' });
  // Mehrere Typen mit Komma (Voll- und Delta-Lauf der Komplettanalyse): der jüngste zählt.
  const ends = String(type).split(',').map(t => lastDoneJobRun(t, bookId, sessionEmail(req))?.ended_at).filter(Boolean).sort();
  res.json({ lastRun: ends.at(-1) || null });
});

// Einzelne Job-Läufe pro Typ — Drill-Down der Job-Statistik in «Meine
// Statistik». Liefert die letzten N Runs (default 20) für (user, type), mit
// `book_id` auf ein Buch eingegrenzt. Nur eigene Läufe (user_email) — darum
// kein Buch-Guard: das Buch filtert, es gewährt nichts.
sharedRouter.get('/runs', (req, res) => {
  const userEmail = sessionEmail(req);
  const bookId = toIntId(req.query.book_id);
  if (bookId) setContext({ book: bookId });
  const type = req.query.type;
  if (!type) return res.status(400).json({ error_code: 'TYPE_REQUIRED' });
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
  const bookClause = bookId ? ' AND book_id = ?' : '';
  const params = bookId ? [userEmail, bookId, type, limit] : [userEmail, type, limit];
  const rows = db.prepare(`
    SELECT job_id, book_id, status, queued_at, started_at, ended_at,
           tokens_in, tokens_out, error, error_params,
           CASE WHEN started_at IS NOT NULL AND ended_at IS NOT NULL
                THEN (julianday(ended_at) - julianday(started_at)) * 86400
                ELSE NULL END AS duration
    FROM job_runs
    WHERE user_email = ?${bookClause} AND type = ?
    ORDER BY COALESCE(ended_at, started_at, queued_at) DESC
    LIMIT ?
  `).all(...params);
  res.json(rows.map(r => {
    let errorParams = null;
    if (r.error_params) {
      try { errorParams = JSON.parse(r.error_params); } catch { /* ignore corrupt JSON */ }
    }
    return {
      jobId:       r.job_id,
      bookId:      r.book_id,
      status:      r.status,
      queuedAt:    r.queued_at,
      startedAt:   r.started_at,
      endedAt:     r.ended_at,
      durationFmt: fmtDuration(r.duration),
      tokensIn:    r.tokens_in || 0,
      tokensOut:   r.tokens_out || 0,
      tokensFmt:   fmtTok((r.tokens_in || 0) + (r.tokens_out || 0)),
      error:       r.error || null,
      errorParams,
    };
  }));
});

// Buch-System-Jobs (BOOK_SYSTEM_JOB_TYPES, userEmail null): Suche und
// Buchlandkarte hängen sich an einen laufenden Lauf — mit der Session-E-Mail fände
// die Suche ihn nie. Dafür muss der Aufrufer das Buch sehen dürfen.
sharedRouter.get('/active', (req, res) => {
  const { type, book_id, page_id } = req.query;
  const entityId = page_id || book_id;
  if (!type || !entityId) return res.status(400).json({ error_code: 'TYPE_ENTITY_REQUIRED' });
  let userEmail = sessionEmail(req);
  if (BOOK_SYSTEM_JOB_TYPES.has(type)) {
    const bookId = requireBook(req, res, book_id, 'viewer');
    if (!bookId) return;
    userEmail = null;
  }
  const jobId = findOccupyingJobId(type, entityId, userEmail);
  if (!jobId) return res.json({ jobId: null });
  const job = jobs.get(jobId);
  // Live-Felder mitliefern, damit ein Wiederaufnehmen nach dem Neuladen sofort den
  // echten Stand zeigt statt bis zum ersten Poll Nullen und den Vorgabe-Umfang.
  res.json({
    jobId: job.id, status: job.status, progress: job.progress,
    statusText: job.statusText, statusParams: job.statusParams,
    tokensIn: job.tokensIn ?? null, tokensOut: job.tokensOut ?? null, tokensPerSec: job.tokensPerSec ?? null,
    passMode: job.passMode ?? null, komplettScope: job.komplettScope ?? null,
  });
});

sharedRouter.delete('/:id', (req, res) => {
  const userEmail = sessionEmail(req);
  const job = jobs.get(req.params.id);
  // Fremde Jobs antworten wie unbekannte (wie GET /:id).
  if (!job || (job.userEmail && job.userEmail !== userEmail)) return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  // Gerade eben fertig geworden: nichts mehr abzubrechen, aber auch kein Fehler.
  if (job.userEmail && !isJobActive(job.id)) return res.json({ ok: true, status: job.status });
  const ok = cancelJob(req.params.id, userEmail);
  if (!ok) return res.status(400).json({ error_code: 'JOB_CANCEL_FAILED', params: { status: job.status } });
  res.json({ ok: true });
});

sharedRouter.get('/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  // Fremde Jobs antworten wie unbekannte: die UUID ist kein Berechtigungsnachweis,
  // und Status/Ergebnis eines Jobs tragen Buchinhalte (Findings, Chat-Antworten).
  if (!job || (job.userEmail && job.userEmail !== sessionEmail(req))) {
    return res.status(404).json({ error_code: 'JOB_NOT_FOUND' });
  }
  // Buchzugriff kann seit dem Start entzogen worden sein; ein Job ohne Buch
  // (Import vor Buchanlage, Autorenprofil, Quellen-Index) braucht nur die E-Mail.
  const bookId = toIntId(job.bookId);
  if (bookId && !guardBook(req, res, bookId, 'viewer')) return;
  res.json(jobView(job));
});

module.exports = { sharedRouter };
