'use strict';
const { randomUUID } = require('crypto');
const logger = require('../../../logger');
const { insertJobRun, endJobRun, updateJobRunModel } = require('../../../db/schema');
const { MAX_TOKENS_OUT, resolveProvider } = require('../../../lib/ai');
const appSettings = require('../../../lib/app-settings');
const { jobs, runningJobs, jobAbortControllers, jobQueue, jobKey, jobDedupKey } = require('./state');
const { _scheduleJobCleanup } = require('./queue');
const { emitJobChange, emitQueueShift } = require('./events');
const { _modelName } = require('./model');
const jobLogBuffer = require('../../../lib/job-log-buffer');
const { jobTypeLabels } = require('../../../lib/esm-bridge');
const embed = require('../../../lib/embed');
const { recordUsageEvent } = require('../../../lib/usage-events');
const { jobTrigger } = require('../../../lib/job-trigger');
const { KATALOG_JOB_TYPES } = require('../../../lib/komplett-scope');
const { abortError } = require('../../../lib/abort.js');

// Job-Ctx (type/user/book) wird via ALS in `drainQueue` gesetzt – jeder
// `logger.*`-Call innerhalb der Job-Funktion erbt ihn automatisch.
// Der frühere Child-Logger ist damit überflüssig; die Funktion bleibt als
// reiner Pass-Through erhalten, damit die zahlreichen Aufruf-Sites
// (`const logger = makeJobLogger(jobId)`) unverändert weiterlaufen.
function makeJobLogger(_jobId) {
  return logger;
}

function fmtTok(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function fmtDuration(seconds) {
  if (seconds == null) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

// Nutzungs-Event zum Job-Ende (docs/usage-events.md), an allen drei Endpunkten
// (fertig, Fehler/Abbruch im Lauf, Abbruch in der Queue). Laufzeit ab Start, nicht
// ab Einreihen — Wartezeit in der Queue ist keine Eigenschaft des Features.
function _recordJobFinished(job) {
  const ms = job.startedAt ? Date.now() - new Date(job.startedAt).getTime() : NaN;
  recordUsageEvent({
    userEmail: job.userEmail, event: 'job.finished', bookId: job.bookId,
    meta: {
      type: job.type, trigger: job.trigger, status: job.status, durationSec: Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : undefined,
      proposals: Number.isInteger(job.result?.proposals) ? job.result.proposals : undefined,
    },
  });
}

function _jobDurationFmt(startedAt) {
  if (!startedAt) return '?';
  const ms = Date.now() - new Date(startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
}

function _jobLogCtx(job) {
  return { job: job.type, user: job.userEmail, book: job.bookId, jobId: job.id };
}

function tps(tok) {
  return tok.ms > 0 ? tok.out / (tok.ms / 1000) : null;
}

/**
 * Baut einen Error, dessen `message` ein i18n-Key ist und der optionale Params trägt.
 * `failJob` liest diese Params und stellt sie dem Frontend als `errorParams` zur Verfügung,
 * damit `t(key, params)` die Meldung in der User-Locale rendern kann.
 */
function i18nError(key, params = null) {
  const err = new Error(key);
  if (params) err.i18nParams = params;
  return err;
}

// Log-Zeilen sind hart gedeckelt: ein Body-Text oder ein Kapitelname, der hier
// ungekürzt mitläuft, macht eine grepbare Logzeile unbrauchbar.
const I18N_LOG_PARAM_MAX = 200;

/**
 * Rendert einen Fehler fürs LOG: i18n-Key + Params. `err.message` ist nur der
 * i18n-Key (das Frontend übersetzt über `t(key, params)`), die Params stehen in
 * `err.i18nParams` — ein `log.warn(\`… ${e.message}\`)` wirft genau die Information
 * weg, die den Fehler eingrenzt (welches Kapitel, welcher Token-Deckel, welche
 * Feldliste fehlte). PFLICHT an jeder Log-Stelle, die einen i18nError SCHLUCKT
 * (Soft-Fail mit Fallback); geworfene Fehler laufen über `failJob`, das es
 * zentral anwendet. Ein Nicht-i18n-Fehler kommt unverändert zurück.
 */
function i18nErrText(err) {
  const msg = (err && typeof err.message === 'string') ? err.message : String(err ?? '');
  const params = err?.i18nParams;
  if (!params || typeof params !== 'object' || Array.isArray(params)) return msg;
  const parts = Object.entries(params)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => {
      const isStr = typeof v === 'string';
      const raw = isStr ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })();
      const cut = raw.length > I18N_LOG_PARAM_MAX ? `${raw.slice(0, I18N_LOG_PARAM_MAX)}…` : raw;
      return `${k}=${isStr ? JSON.stringify(cut) : cut}`;
    });
  return parts.length ? `${msg} {${parts.join(', ')}}` : msg;
}

/**
 * Helper: content-store-Errors mit `e.status` in i18nError-Form uebersetzen.
 * Job-Handler wrappen ihre content-store-Calls damit. Andere Fehler (Abort,
 * AssertionError, ...) werden unveraendert weitergeworfen.
 */
function contentHttpError(e) {
  if (e?.status) return i18nError('job.error.contentStore', { status: e.status, text: e.bodyText });
  return e;
}

// Leerer Export-Scope (Buch/Kapitel/Seite ohne Inhalt) → i18n-Fehler fuer failJob.
// Geteilt von PDF-, EPUB- und DOCX-Export; null bei jedem anderen Fehler.
const _EMPTY_SCOPE_KEYS = {
  BOOK_EMPTY: 'job.error.bookEmpty',
  CHAPTER_EMPTY: 'job.error.chapterEmpty',
  PAGE_EMPTY: 'job.error.pageEmpty',
};
function emptyScopeError(e) {
  const key = _EMPTY_SCOPE_KEYS[e?.code];
  return key ? i18nError(key) : null;
}

const _isActive = (job) => job?.status === 'queued' || job?.status === 'running';

/**
 * Sperr-Prüfung: jobId des wartenden oder laufenden Jobs zu diesem Schlüssel, auch wenn
 * er schon abgebrochen ist und nur noch ausläuft (er kann bis zu seinem Ende schreiben).
 * Für Vorbedingungen gegen einen ANDEREN Job-Typ und für die Chats; der Dedup-Check
 * eines neuen Starts nimmt `findActiveJobId`.
 */
function findOccupyingJobId(type, entityId, userEmail) {
  const id = runningJobs.get(jobKey(type, entityId, userEmail));
  return id && _isActive(jobs.get(id)) ? id : null;
}

/** Dieselbe Sperr-Prüfung über alle Katalog-Läufe (voll und «Nur Änderungen») eines Buchs. */
function findOccupyingKatalogJobId(bookId, userEmail) {
  for (const type of KATALOG_JOB_TYPES) {
    const id = findOccupyingJobId(type, bookId, userEmail);
    if (id) return id;
  }
  return null;
}

/**
 * Dedup-Prüfung: jobId des AKTIVEN Jobs, an den sich ein neuer Start hängen darf, oder null.
 * Nicht die nackte `runningJobs`-Lookup nehmen: sie kennt den Status nicht. Ein abgebrochener,
 * noch auslaufender Job zählt nicht — sonst endete der neue Klick mit ihm als «Abgebrochen».
 * Der neue Lauf wartet in der Queue auf sein Ende (queue.js#drainQueue).
 */
function findActiveJobId(type, entityId, userEmail) {
  const id = findOccupyingJobId(type, entityId, userEmail);
  return id && !jobs.get(id).cancelled ? id : null;
}

// Dedup-Eintrag nur räumen, wenn er noch auf diesen Job zeigt: nach einem Neustart
// während des Abbruchs gehört er schon dem Nachfolger.
function _releaseDedup(job) {
  const key = jobDedupKey(job);
  if (runningJobs.get(key) === job.id) runningJobs.delete(key);
}

/** Aktiver (queued/running) Job eines Typs für ein Buch, egal welcher User — für
 *  Jobs, deren Ergebnis am Buch hängt statt am User (Inhaltsangaben): ein zweiter
 *  Lauf daneben arbeitete dieselben Abschnitte ab und zahlte doppelt. */
function findActiveBookJobId(type, bookId) {
  const book = String(bookId);
  for (const job of jobs.values()) {
    if (job.type === type && job.bookId === book && (job.status === 'queued' || job.status === 'running')) return job.id;
  }
  return null;
}

// job_runs.provider/model ist die Grundlage von Job-Statistik, Admin-Nutzung und
// /metrics — es muss zeigen, was der Lauf TATSÄCHLICH benutzt, nicht das Chat-Modell
// der Instanz. Drei Klassen:
//  - EMBED_JOB_TYPES: laufen auf dem Embedding-Modell (embed.*), kein Chat-Call — die
//    Index-Läufe (/v1/embeddings) und die Konsumenten der Vektoren (Redundanz-Radar,
//    Buchlandkarte, Motiv-/Beat-/Figuren-Anker). Die hybriden Anker/Scans fallen ohne
//    Embedding-Backend auf rein lexikalisch zurück und ziehen dann per setJobModel NULL nach.
//  - STT_JOB_TYPES: Whisper-Transkription (stt.*) → provider 'stt', model = stt.model.
//  - NO_AI_JOB_TYPES: gar kein Modell (Wortschatz, Exporte, Importe, Blog-Syncs,
//    Link-Prüfung, Training der Semantik-Kalibrierung) → provider/model NULL (UI zeigt «—»).
//  - alle übrigen: Chat-Provider des Users samt Modellstufe (Zeile in JOB_TIER_CATALOG).
// Jeder Job-Typ steht in genau einer Klasse — Regel: routes/jobs/CLAUDE.md, Gate:
// tests/unit/job-model-class.test.js.
const EMBED_PROVIDER = 'embed';
const EMBED_JOB_TYPES = new Set([
  'embed-index', 'source-embed-index', 'chat-embed-index',
  'redundancy', 'book-map', 'motif-scan', 'beat-anchor', 'figur-anchor',
]);
const STT_PROVIDER = 'stt';
const STT_JOB_TYPES = new Set(['interview-transcribe']);
const NO_AI_JOB_TYPES = new Set([
  'lexicon-scan', 'research-link-check', 'semantic-learning',
  'pdf-export', 'epub-export', 'docx-export', 'submission-package', 'manuscript-import', 'word-review', 'book-import',
  'blog-import', 'blog-pull', 'blog-push', 'blog-reconcile', 'blog-repull',
  'hubspot-import', 'hubspot-images', 'hubspot-push', 'hubspot-reconcile',
  'hubspot-pull', 'hubspot-stats', 'hubspot-state',
]);

function createJob(type, bookId, userEmail, label, labelParams = null, dedupId = null) {
  const id = randomUUID();
  const dedupValue = dedupId != null ? String(dedupId) : null;
  const key = jobKey(type, dedupValue ?? bookId, userEmail);
  // Embedding-Läufe fahren keinen Chat-Call, sondern /v1/embeddings. Sie lösen darum
  // gar keinen Chat-Provider auf, sondern tragen die Embedding-Marke samt `embed.model` —
  // sonst wies die Job-Statistik für jeden Lauf das globale Chat-Modell aus (Bug: „claude"
  // bei bge-m3). Der Endpunkt ist self-hosted; costUsd gibt für provider != 'claude'
  // ohnehin 0 zurück.
  let provider, model;
  if (NO_AI_JOB_TYPES.has(type)) {
    provider = null;
    model = null;
  } else if (STT_JOB_TYPES.has(type)) {
    provider = STT_PROVIDER;
    model = String(appSettings.get('stt.model') || '').trim() || null;
  } else if (EMBED_JOB_TYPES.has(type)) {
    provider = EMBED_PROVIDER;
    model = embed.getConfig().model;
  } else {
    // Effektiver (per-User aufgeloester) Provider, nicht der globale: der Job laeuft mit dem
    // Provider des zugewiesenen KI-Profils, und job_runs.provider/model sind die Grundlage
    // der Kostenrechnung. Ohne Aufloesung verbucht ein Profil-Lauf unter fremdem Tarif.
    provider = resolveProvider({ userEmail: userEmail || null });
    model = _modelName(provider);
    // Modell der Stufe des Jobs (shared/model-tier.js, Claude und openai-compat) —
    // job_runs.model muss das TATSÄCHLICH genutzte Modell spiegeln, sonst verbucht das
    // Kosten-Tracking z.B. einen Haiku-Lauf zum Opus-Tarif.
    model = require('./model-tier').tierModel(type, provider, { userEmail: userEmail || null });
  }
  jobs.set(id, {
    id, type, bookId: String(bookId), dedupId: dedupValue, userEmail: userEmail || null,
    label: label || null,
    labelParams: labelParams || null,
    provider, model,
    status: 'queued', progress: 0, statusText: 'job.queued', statusParams: null,
    tokensIn: 0, tokensOut: 0, cacheReadIn: 0, cacheCreationIn: 0, cacheCreation1hIn: 0, tokensPerSec: null,
    webSearches: 0,
    maxTokensOut: MAX_TOKENS_OUT,
    result: null, error: null, errorParams: null,
    startedAt: null, endedAt: null,
    cancelled: false,
    trigger: jobTrigger(),
  });
  jobAbortControllers.set(id, new AbortController());
  jobLogBuffer.open(id);
  try { insertJobRun({ id, type, bookId: String(bookId), userEmail, label, provider, model }); } catch (e) {
    logger.error(`insertJobRun: ${e.message}`, { job: type, user: userEmail, book: bookId });
  }
  recordUsageEvent({ userEmail, event: 'job.queued', bookId, meta: { type, trigger: jobs.get(id).trigger } });
  runningJobs.set(key, id);
  return id;
}

function updateJob(id, updates) {
  const job = jobs.get(id);
  if (!job || job.status !== 'running') return;
  // statusText-Setzer dürfen statusParams gezielt zurücksetzen: wenn nur
  // statusText gesetzt wird, wird ein evtl. alter statusParams geleert,
  // damit Platzhalter aus älteren Meldungen nicht nachwirken.
  if ('statusText' in updates && !('statusParams' in updates)) {
    updates = { ...updates, statusParams: null };
  }
  if (updates.progress != null && updates.progress < (job.progress || 0)) {
    // Parallel-Branch mit niedrigerem Fortschritt darf progress nicht zurücksetzen,
    // statusText darf aber aktualisiert werden – der User sieht so, was gerade läuft.
    const { progress: _, ...rest } = updates;
    Object.assign(job, rest);
  } else {
    Object.assign(job, updates);
  }
  emitJobChange(job);
}

// Provider/Modell im Job-Record nachziehen, wenn der Lauf die echte Konfiguration
// gelesen hat (`embed.getConfig()`). createJob kennt sie nur zum Einreihen-Zeitpunkt;
// ändert ein Admin `embed.model` zwischen Einreihen und Start, soll der Record trotzdem
// das Modell führen, mit dem tatsächlich embeddet wurde. Kein Status-Gate wie updateJob —
// der Job läuft zu diesem Zeitpunkt. Das Ledger entsteht in endJobRun aus der frischen
// job_runs-Zeile, dieser Write muss also vorher stattfinden.
function setJobModel(id, provider, model) {
  const job = jobs.get(id);
  if (!job) return;
  job.provider = provider;
  job.model = model;
  try { updateJobRunModel(id, provider, model); }
  catch (e) { logger.error(`updateJobRunModel: ${e.message}`, _jobLogCtx(job)); }
}

function completeJob(id, result, tokensPerSec = null, detail = null) {
  const job = jobs.get(id);
  if (!job) return;
  if (!_isActive(job)) {
    logger.warn(`completeJob auf beendetem Job ignoriert (${job.status}).`, _jobLogCtx(job));
    return;
  }
  // Waehrend des Laufs abgebrochen (cancelJob setzt nur das Flag + Signal): der
  // User hat «Abbrechen» gesehen, also endet der Job auch so — ein Job, dessen
  // Schleife das Signal nicht prueft, kaeme sonst als «fertig» zurueck.
  if (job.cancelled) {
    failJob(id, abortError());
    return;
  }
  Object.assign(job, { status: 'done', progress: 100, result, tokensPerSec, endedAt: new Date().toISOString() });
  try {
    endJobRun(id, 'done', job.tokensIn, job.tokensOut, job.cacheReadIn, job.cacheCreationIn, job.cacheCreation1hIn, tokensPerSec, null, null, job.webSearches);
  } catch (e) {
    logger.error(`endJobRun: ${e.message}`, _jobLogCtx(job));
  }
  // Zentrales Done-Log — ALS-Ctx liefert [type|user|book|jobId8].
  // Job-Module geben semantisches Detail (Note, Pages, Beanstandungen…) als 4. Arg mit.
  const cacheSeg = (job.cacheReadIn || job.cacheCreationIn)
    ? ` cache=${fmtTok(job.cacheReadIn)}r/${fmtTok(job.cacheCreationIn)}w`
    : '';
  const detailSeg = detail ? `${detail}, ` : '';
  logger.info(
    `Fertig (${_jobDurationFmt(job.startedAt)}, ${detailSeg}${fmtTok(job.tokensIn)}↑ ${fmtTok(job.tokensOut)}↓${cacheSeg}${job.provider ? `, ${job.provider}/${job.model}` : ''})`,
    _jobLogCtx(job),
  );
  _releaseDedup(job);
  jobAbortControllers.delete(id);
  _scheduleJobCleanup(id);
  jobLogBuffer.clear(id);
  emitJobChange(job, true);
  _recordJobFinished(job);
  if (job.userEmail) {
    const notify = require('../../../lib/notify');
    notify.maybeNotifyBudgetOverrun(job.userEmail)
      .catch(e => logger.warn(`notify budget: ${e.message}`, _jobLogCtx(job)));
  }
}

function failJob(id, err) {
  const job = jobs.get(id);
  if (!job) return;
  // Ein Job endet genau einmal: ein Fehler im Nachlauf macht aus «fertig» kein «Fehler».
  if (!_isActive(job)) {
    logger.warn(`failJob auf beendetem Job ignoriert (${job.status}): ${i18nErrText(err)}`, _jobLogCtx(job));
    return;
  }
  // lib/http-util.js wirft auch einen Netz-Timeout als AbortError, aber mit String-`code`.
  // Das ist ein Fehler, kein Abbruch. (DOMException.code ist eine Zahl.)
  const isTimeout = err?.name === 'AbortError' && typeof err.code === 'string';
  if (isTimeout && !job.cancelled) {
    err = Object.assign(i18nError('job.error.networkTimeout'), { cause: err, code: err.code });
  }
  const isCancelled = job.cancelled || err?.name === 'AbortError';
  const status = isCancelled ? 'cancelled' : 'error';
  const errorMsg = isCancelled ? 'job.cancelled' : (err.message || String(err));
  const errorParams = isCancelled ? null : (err?.i18nParams || null);
  Object.assign(job, { status, error: errorMsg, errorParams, progress: isCancelled ? job.progress : 0, endedAt: new Date().toISOString() });
  try {
    endJobRun(id, status, job.tokensIn, job.tokensOut, job.cacheReadIn, job.cacheCreationIn, job.cacheCreation1hIn, null, errorMsg, errorParams, job.webSearches);
  } catch (e) {
    logger.error(`endJobRun: ${e.message}`, _jobLogCtx(job));
  }
  // Zentrales Terminal-Log: Cancellation als info, echte Fehler als warn
  // (Job-Modul hat ggf. bereits ein Error mit Stack geschrieben).
  if (isCancelled) {
    logger.info(`Abgebrochen (${_jobDurationFmt(job.startedAt)})`, _jobLogCtx(job));
  } else {
    logger.warn(`Fehlgeschlagen (${_jobDurationFmt(job.startedAt)}): ${i18nErrText(err)}`, _jobLogCtx(job));
  }
  // Log-Snapshot + Stack synchron auf job stashen, BEVOR Buffer geleert wird;
  // notify-Pfad ist async fire-and-forget und liest die Felder aus job.
  job._logExcerpt = jobLogBuffer.snapshot(id);
  job._errorStack = (err && typeof err.stack === 'string') ? err.stack : null;
  _releaseDedup(job);
  jobAbortControllers.delete(id);
  _scheduleJobCleanup(id);
  jobLogBuffer.clear(id);
  emitJobChange(job, true);
  _recordJobFinished(job);
  if (!isCancelled) {
    // Fehler-Tracking (aus ohne SENTRY_DSN): als Warnung, gruppiert nach Job-Typ + Fehler-Key.
    require('../../../lib/sentry').captureJobFailure({
      type: job.type, jobId: id, provider: job.provider, model: job.model, bookId: job.bookId,
      userEmail: job.userEmail, errorKey: errorMsg, params: errorParams, stack: job._errorStack,
    });
    const notify = require('../../../lib/notify');
    const httpStatus = (err && typeof err.status === 'number') ? err.status : null;
    if (errorMsg === 'job.error.aiTruncated') {
      notify.maybeNotifyTokenCapHit(job, errorMsg)
        .catch(e => logger.warn(`notify token-cap: ${e.message}`, _jobLogCtx(job)));
    } else {
      notify.maybeNotifyJobFailed(job, errorMsg, httpStatus)
        .catch(e => logger.warn(`notify job-fail: ${e.message}`, _jobLogCtx(job)));
    }
    if (job.userEmail) {
      notify.maybeNotifyBudgetOverrun(job.userEmail)
        .catch(e => logger.warn(`notify budget: ${e.message}`, _jobLogCtx(job)));
    }
  }
}

/** In Schleifen ohne eigenes AbortSignal (Importe): wirft AbortError, sobald
 *  der User den laufenden Job abgebrochen hat. failJob setzt dann `cancelled`. */
// AbortSignal des laufenden Jobs (oder undefined) — für fetch/KI-Calls und
// throwIfSignalAborted. Abbrechen setzt es über cancelJob.
function jobAbortSignal(id) {
  return jobAbortControllers.get(id)?.signal;
}

function throwIfCancelled(id) {
  if (jobs.get(id)?.cancelled) throw abortError();
}

/** Ist der Job noch in der Warteschlange oder laeuft er? (Import-Puffer
 *  geben ihren Platz frei, sobald ihr Job terminal ist.) */
function isJobActive(id) {
  return _isActive(jobs.get(id));
}

function cancelJob(id, userEmail) {
  const job = jobs.get(id);
  if (!job) return false;
  if (job.userEmail !== (userEmail || null)) return false;
  if (job.status === 'queued') {
    const idx = jobQueue.findIndex(e => e.jobId === id);
    if (idx !== -1) jobQueue.splice(idx, 1);
    Object.assign(job, { status: 'cancelled', error: 'job.cancelled', errorParams: null, endedAt: new Date().toISOString() });
    try { endJobRun(id, 'cancelled', 0, 0, 0, 0, 0, null, 'job.cancelled'); } catch (e) {
      logger.error(`endJobRun: ${e.message}`, { job: job.type, user: job.userEmail, book: job.bookId });
    }
    _releaseDedup(job);
    jobAbortControllers.delete(id);
    _scheduleJobCleanup(id);
    jobLogBuffer.clear(id);
    emitJobChange(job, true);
    _recordJobFinished(job);
    emitQueueShift();
    logger.info('Aus Warteschlange entfernt und abgebrochen.', _jobLogCtx(job));
    return true;
  }
  if (job.status === 'running') {
    job.cancelled = true;
    const ctrl = jobAbortControllers.get(id);
    if (ctrl) ctrl.abort();
    emitJobChange(job); // «Wird abgebrochen …» (serialize.js#_liveStatus)
    logger.info('Abbruch signalisiert.', _jobLogCtx(job));
    return true;
  }
  return false;
}

// ── Statistik-Konfiguration ───────────────────────────────────────────────────
// Typ → Label-Key: eine Tabelle für Server und Browser, public/js/job-type-labels.js.
const { JOB_TYPE_LABELS } = jobTypeLabels();

// Job-Typen, die vom Superjob (komplett-analyse) abgedeckt werden und nicht in der Statistik erscheinen sollen
const STATS_EXCLUDED_TYPES = ['figures', 'soziogramm', 'szenen', 'locations', 'figure-events', 'consolidate-zeitstrahl', 'kontinuitaet'];

module.exports = {
  makeJobLogger,
  fmtTok, fmtDuration, _jobDurationFmt, _jobLogCtx, tps,
  i18nError, i18nErrText, contentHttpError, emptyScopeError,
  findActiveJobId, findOccupyingJobId, findOccupyingKatalogJobId, findActiveBookJobId,
  createJob, updateJob, setJobModel, completeJob, failJob, cancelJob, isJobActive, throwIfCancelled, jobAbortSignal,
  EMBED_PROVIDER, EMBED_JOB_TYPES, STT_PROVIDER, STT_JOB_TYPES, NO_AI_JOB_TYPES,
  JOB_TYPE_LABELS, STATS_EXCLUDED_TYPES,
};
