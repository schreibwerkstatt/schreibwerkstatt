const winston = require('winston');
const { isMainThread, parentPort } = require('node:worker_threads');
const { getContext, als } = require('./lib/log-context');
const jobLogBuffer = require('./lib/job-log-buffer');
const sentry = require('./lib/sentry');
const logTrail = require('./lib/log-trail');

// Pfad aus lib/log-file.js (ENV LOG_DIR, Default: App-Wurzel).
const { LOG_FILE } = require('./lib/log-file');

// Merged ALS-Context in jedes Log-Info-Objekt; explizite Felder am Call-Site
// haben Vorrang (info.job ?? c.job).
const enrichWithContext = winston.format((info) => {
  const c = getContext();
  if (info.job   == null && c.job   != null) info.job   = c.job;
  if (info.user  == null && c.user  != null) info.user  = c.user;
  if (info.book  == null && c.book  != null) info.book  = c.book;
  if (info.jobId == null && c.jobId != null) info.jobId = c.jobId;
  return info;
});

// Log-Spur fürs Fehler-Tracking (nur mit SENTRY_DSN): jede Zeile landet in der
// Spur ihres ALS-Kontexts (Request, Job, Cron); eine error-Zeile nimmt die Spur
// davor als Symbol mit, der Sentry-Transport macht daraus Breadcrumbs. Hier im
// Format, weil nur dieser Schritt sicher synchron im ALS-Kontext des Aufrufers
// läuft.
const recordTrail = winston.format((info) => {
  const store = als.getStore();
  if (!store) return info;
  if (info.level === 'error') info[sentry.LOG_TRAIL] = logTrail.snapshot(store);
  logTrail.record(store, { level: info.level, message: info.message, scope: info.job });
  return info;
});

// Im Worker (lib/worker-task.js) schreibt nicht der Worker, sondern der
// Hauptprozess: zwei Schreiber auf eine rotierende Datei verlieren Zeilen, und
// Kontext, Job-Log und Fehler-Tracking haengen am Hauptprozess.
function _workerLogger() {
  const Transport = require('winston-transport');
  class ToMain extends Transport {
    log({ level, message, stack, job, user, book, jobId }, callback) {
      const entry = { level, message: String(message ?? '') };
      for (const [k, v] of Object.entries({ stack, job, user, book, jobId })) if (v != null) entry[k] = v;
      parentPort.postMessage({ type: 'log', entry });
      callback();
    }
  }
  return winston.createLogger({
    level: process.env.LOG_LEVEL || 'info',
    format: winston.format.errors({ stack: true }),
    transports: [new ToMain()],
  });
}

const logger = (!isMainThread && parentPort) ? _workerLogger() : winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    enrichWithContext(),
    ...(sentry.isEnabled() ? [recordTrail()] : []),
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.printf(({ timestamp, level, message, job, user, book, jobId, stack }) => {
      const scope = job || 'app';
      const u = user || '-';
      const t = book != null && book !== '' ? String(book) : '-';
      const j = jobId ? `|${String(jobId).slice(0, 8)}` : '';
      const tail = stack ? `\n${stack}` : '';
      const out = `${timestamp} [${level.toUpperCase()}] [${scope}|${u}|${t}${j}] ${message}${tail}`;
      if (jobId) jobLogBuffer.append(jobId, out);
      return out;
    })
  ),
  transports: [
    new winston.transports.File({ filename: LOG_FILE, maxsize: 5 * 1024 * 1024, maxFiles: 5, tailable: true }),
    new winston.transports.Console(),
  ],
});

// Fehler-Tracking (GlitchTip/Sentry): nur bei gesetztem SENTRY_DSN, nur Level
// error. Ein Aufruf mit `{ sentry: false }` ist schon als Exception gemeldet.
if (isMainThread && sentry.isEnabled()) logger.add(sentry.makeWinstonTransport());

module.exports = logger;
