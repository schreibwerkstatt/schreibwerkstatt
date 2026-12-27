'use strict';
// Grenzen des Demo-Kontos (lib/demo-user.js). Der Zugang ist oeffentlich und wird
// von allen Besuchern geteilt; was fuer ein eigenes Konto harmlos ist, ist es hier
// nicht. Betrifft ausschliesslich Requests dieses einen Kontos — auf Instanzen
// ohne DEMO_EMAIL laeuft jeder Request ungeprueft durch.
//
//   Verbindungen   Zugangsdaten zu WordPress/HubSpot und ein eigener KI-Zugang
//                  lassen sich nicht hinterlegen: der naechste Besucher koennte
//                  damit publizieren bzw. auf fremde Kosten rechnen.
//   Uploads        Koerper liegen beim Import ganz im Arbeitsspeicher. Groesse und
//                  Zahl gleichzeitiger Uploads sind gedeckelt.
//   Warteschlange  Hoechstens MAX_QUEUED wartende Jobs; die KI-Hardware dahinter
//                  teilt sich die Demo unter Umstaenden mit anderen Instanzen.
//
// Mails und die IP in der Geraeteliste sind an ihrer Stelle geregelt
// (isDemoAccount in lib/notify.js, lib/mailer.js, routes/book-access.js,
// routes/usersettings/device-tokens.js).

const express = require('express');
const { sessionEmail } = require('./acl');
const { isDemoAccount } = require('./demo-user');
const logger = require('../logger');

const MB = 1024 * 1024;
const MAX_QUEUED = 10;
const MAX_UPLOAD_BYTES = 32 * MB;      // knapp ueber dem PDF-Limit (lib/pdf-extract.js)
const LARGE_UPLOAD_BYTES = 1 * MB;     // erst ab hier zaehlt ein Request als Upload
const MAX_PARALLEL_UPLOADS = 4;
const RETRY_AFTER_SEC = 30;

const READ_OR_REMOVE = new Set(['GET', 'HEAD', 'OPTIONS', 'DELETE']);

function _queuedJobs() {
  const { jobs, jobQueue } = require('../routes/jobs/shared/state');
  return jobQueue.filter(e => isDemoAccount(jobs.get(e.jobId)?.userEmail)).length;
}

function _busy(res) {
  res.set('Retry-After', String(RETRY_AFTER_SEC));
  res.status(429).json({ error_code: 'DEMO_BUSY' });
}

function demoGuard() {
  // Ein Router statt eigener Pfadvergleiche: er matcht wie die App selbst (ohne
  // Ruecksicht auf Gross-/Kleinschreibung), `/BLOG/…` kommt also nicht vorbei.
  const limits = express.Router();
  let activeUploads = 0;

  limits.use((req, res, next) => {
    // Ohne Laengenangabe laesst sich die Groesse nicht vorab pruefen. Browser und
    // Reverse-Proxy schicken sie immer mit.
    const length = req.headers['transfer-encoding'] ? Infinity : Number(req.headers['content-length'] || 0);
    if (length <= LARGE_UPLOAD_BYTES) return next();
    // Der Body bleibt ungelesen: Verbindung schliessen statt ihn abzuwarten.
    res.set('Connection', 'close');
    if (length > MAX_UPLOAD_BYTES) {
      logger.warn(`[demo-guard] Upload abgelehnt (${length} Bytes) ${req.method} ${req.path}`);
      return res.status(413).json({ error_code: 'DEMO_UPLOAD_TOO_LARGE', params: { mb: MAX_UPLOAD_BYTES / MB } });
    }
    if (activeUploads >= MAX_PARALLEL_UPLOADS) {
      logger.warn(`[demo-guard] zu viele Uploads gleichzeitig ${req.method} ${req.path}`);
      return _busy(res);
    }
    res.removeHeader('Connection');
    activeUploads++;
    res.once('close', () => { activeUploads--; }); // feuert auch bei Abbruch
    next();
  });

  limits.use(['/blog', '/hubspot', '/me/ai-access'], (req, res, next) => {
    if (READ_OR_REMOVE.has(req.method)) return next();
    logger.warn(`[demo-guard] Verbindung abgelehnt ${req.method} ${req.originalUrl}`);
    res.status(403).json({ error_code: 'DEMO_RESTRICTED' });
  });

  limits.use('/jobs', (req, res, next) => {
    if (req.method !== 'POST' || _queuedJobs() < MAX_QUEUED) return next();
    logger.warn(`[demo-guard] Warteschlange voll ${req.originalUrl}`);
    _busy(res);
  });

  return (req, res, next) => (isDemoAccount(sessionEmail(req)) ? limits(req, res, next) : next());
}

module.exports = { demoGuard, MAX_QUEUED, MAX_UPLOAD_BYTES, MAX_PARALLEL_UPLOADS };
