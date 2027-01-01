'use strict';
// Fehler-Tracking über das Sentry-Protokoll (Sentry oder ein self-hosted
// GlitchTip). Ganz aus, solange SENTRY_DSN leer ist: dann wird @sentry/node nicht
// einmal geladen, kein Handler, kein Transport, kein Netz — lokale Entwicklung,
// Tests, CI und Selbst-Hoster merken nichts davon.
//
// Server: `initSentry()` läuft als zweite Zeile von server.js (nach dotenv, vor
// express), damit die HTTP-Instrumentierung jeden Request isoliert. Gemeldet
// werden unbehandelte Exceptions/Rejections (Default-Integrationen des SDK),
// 5xx aus dem finalen Express-Fehler-Handler (lib/async-routes.js) und jedes
// `logger.error` über den Winston-Transport unten. Kein Tracing, kein Profiling.
//
// Browser: `/config` reicht DSN, Umgebung und Version als `errorTracking` an
// die SPA (public/js/error-tracking.js); der DSN-Public-Key ist kein Secret.
//
// Datenschutz: Manuskripte, Prompts und KI-Antworten sind User-Inhalt und
// verlassen den Server nie. Darum `DATA_COLLECTION` (SDK 11: `dataCollection`
// ersetzt das wirkungslose `sendDefaultPii` und sammelt ohne Angabe ALLES —
// Bodies, Header, Cookies, Query, KI-Ein-/Ausgaben, lokale Variablen) mit jedem
// Schalter aus, kein Request-Body (`maxRequestBodySize: 'none'`), keine
// Console-Breadcrumbs (die Log-Zeilen tragen die E-Mail im Kontext-Slot), und
// `scrubEvent` entfernt vor dem Versand Body, Cookies, Query, Header ausser
// User-Agent, Share-Tokens im Pfad und E-Mail-Adressen in Texten.
//
// User-Bezug: nur die numerische `app_users.id` (pseudonym, nie die E-Mail),
// damit GlitchTip «betroffene User» zählen kann. Gesetzt je Request
// (`setRequestUser`, server.js), je Log-Meldung aus dem Log-Kontext, je
// Job-Fehlschlag und je weitergeleitetem Client-Report; im Browser über
// `browserConfig(email).userId`.
//
// Log-Spur: jedes Event aus einem Request, Job oder Cron-Lauf (Winston-
// Transport, finaler Fehler-Handler, failJob) trägt die letzten Log-Zeilen
// desselben Kontexts als Breadcrumbs (lib/log-trail.js, befüllt im
// Logger-Format), maskiert wie dort beschrieben.
//
// Zusätzlich zu Fehlern: fehlgeschlagene Jobs als Warnung (`captureJobFailure`,
// aus failJob) und Client-Reports, die das Browser-SDK nicht sieht
// (`captureClientReport`, aus /telemetry/js-error: Boot-Ausfall inkl.
// SW-Install, Save-Ausfall).

const { getVersion } = require('./version');
const { als } = require('./log-context');
const logTrail = require('./log-trail');

// Am Winston-Info-Objekt einer error-Zeile: die Log-Spur davor (logger.js).
const LOG_TRAIL = Symbol.for('schreibwerkstatt.logTrail');

const DSN = String(process.env.SENTRY_DSN || '').trim();
const ENVIRONMENT = String(process.env.SENTRY_ENVIRONMENT || '').trim() || 'production';

let Sentry = null;

// Jeder Schalter aus (Typ: @sentry/core types/datacollection.d.ts). Gilt
// wortgleich für den Browser (public/js/error-tracking.js); beide gegated in
// tests/unit/error-tracking.test.mjs.
const DATA_COLLECTION = Object.freeze({
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
});

function isEnabled() {
  return Sentry !== null;
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Share-Link-Token (routes/share) ist ein Lese-Schlüssel: nie im Klartext raus.
const SHARE_TOKEN_RE = /(\/share\/(?:api\/)?)[^/?#]+/g;

function scrubText(s) {
  return typeof s === 'string' ? s.replace(EMAIL_RE, '[email]') : s;
}

function scrubUrl(u) {
  if (typeof u !== 'string') return u;
  return u.split('?')[0].replace(SHARE_TOKEN_RE, '$1[token]');
}

/** Entfernt alles, was User-Inhalt oder Zugangsdaten tragen kann (pure, testbar). */
function scrubEvent(event) {
  if (!event) return event;
  if (event.request) {
    const ua = event.request.headers?.['user-agent'];
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    delete event.request.env;
    event.request.headers = ua ? { 'user-agent': ua } : {};
    event.request.url = scrubUrl(event.request.url);
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
  event.message = scrubText(event.message);
  if (event.logentry) event.logentry.message = scrubText(event.logentry.message);
  for (const ex of event.exception?.values || []) ex.value = scrubText(ex.value);
  if (event.extra) {
    for (const k of Object.keys(event.extra)) event.extra[k] = scrubText(event.extra[k]);
  }
  if (Array.isArray(event.breadcrumbs)) {
    for (const b of event.breadcrumbs) {
      b.message = scrubText(b.message);
      if (b.data?.url) b.data.url = scrubUrl(b.data.url);
    }
  }
  return event;
}

// E-Mail → app_users.id. Gecacht, weil jeder Request und jede Log-Zeile fragt;
// ein unbekannter User (noch nicht angelegt) wird nicht gecacht.
const _userIds = new Map();
const USER_ID_CACHE_MAX = 2000;
let _lookupUserId = (email) => require('../db/app-users').getUser(email)?.id ?? null;
const { normEmail } = require('./email-norm.js');
/** Nur für Tests: Lookup ersetzen (ohne DB) und Cache leeren. */
function _setUserIdLookup(fn) { _lookupUserId = fn; _userIds.clear(); }
function userIdFor(email) {
  const e = normEmail(email);
  if (!e.includes('@')) return null; // 'system' (Cron), '-' u. ä.
  if (_userIds.has(e)) return _userIds.get(e);
  let id = null;
  try { id = _lookupUserId(e); } catch { id = null; }
  if (id == null) return null;
  if (_userIds.size >= USER_ID_CACHE_MAX) _userIds.clear();
  _userIds.set(e, id);
  return id;
}

function _setUser(scope, email) {
  const id = userIdFor(email);
  if (id != null) scope.setUser({ id: String(id) });
}

const BREADCRUMB_LEVEL = { error: 'error', warn: 'warning', info: 'info', debug: 'debug' };

/** Log-Spur als Breadcrumbs an den Scope; ohne `trail` die des laufenden Kontexts. */
function _addTrail(scope, trail = logTrail.snapshot(als.getStore())) {
  for (const e of trail || []) {
    scope.addBreadcrumb({
      type: 'default',
      category: `log.${e.scope}`,
      level: BREADCRUMB_LEVEL[e.level] || 'info',
      message: e.message,
      timestamp: e.timestamp,
    });
  }
}

function initSentry() {
  if (!DSN || Sentry) return;
  Sentry = require('@sentry/node');
  // Ersetzt bzw. entfernt: Http (ohne Body/Sessions/Breadcrumbs), Express (der
  // finale Fehler-Handler meldet selbst — sonst doppelt), Console (Log-Zeilen mit
  // E-Mail als Breadcrumb), Release-Health-Sessions, lokale Variablen.
  const DROP = new Set(['Http', 'Express', 'Console', 'ProcessSession', 'LocalVariablesAsync', 'LocalVariables']);
  Sentry.init({
    dsn: DSN,
    environment: ENVIRONMENT,
    release: getVersion(),
    dataCollection: DATA_COLLECTION,
    includeLocalVariables: false,
    // Log-Meldungen (captureMessage aus dem Winston-Transport) ohne künstlichen
    // Stack: das SDK machte daraus eine Exception ohne Typ, GlitchTip bildet den
    // Titel aus dem Typ und zeigte «?». Der Stack wäre ohnehin der des Transports;
    // der echte steht als Extra `stack` am Event. Echte Exceptions tragen ihren
    // Stack unabhängig davon.
    attachStacktrace: false,
    integrations: (defaults) => [
      ...defaults.filter((i) => !DROP.has(i.name)),
      Sentry.httpIntegration({ maxRequestBodySize: 'none', sessions: false, spans: false, breadcrumbs: false }),
      Sentry.expressIntegration({ shouldHandleError: () => false }),
    ],
    beforeSend: scrubEvent,
    beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
  });
}

/** Meldet einen Fehler aus dem finalen Express-Handler (nur 5xx, 4xx sind Client-Sache). */
function captureRequestError(err, req) {
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    scope.setTag('route', `${req.method} ${scrubUrl(req.baseUrl + (req.route?.path || req.path || ''))}`);
    _setUser(scope, req.session?.user?.email);
    _addTrail(scope);
    Sentry.captureException(err instanceof Error ? err : new Error(String(err?.message || err)));
  });
}

/** User des laufenden Requests am Isolations-Scope (je Request eigener Scope
 *  der HTTP-Instrumentierung): jedes Event dieses Requests trägt die ID. */
function setRequestUser(email) {
  if (!Sentry || !email) return;
  _setUser(Sentry.getIsolationScope(), email);
}

/** Nur Zahlen/Booleans aus den i18n-Parametern eines Fehlers: Namen, Titel u. ä.
 *  können User-Inhalt sein (pure, testbar). */
function numericParams(params) {
  if (!params || typeof params !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

// Merkliste für genau einen Event-Loop-Tick: ein Job-Catch schreibt `logger.error(...)`
// und ruft synchron danach `failJob` → `captureJobFailure`. Der Winston-Transport
// sendet seine Log-Events um einen Tick verzögert und findet diesen Eintrag vorher
// (FIFO der `setImmediate`-Callbacks). Abgeräumt wird spätestens durch den eigenen
// Cleanup-`setImmediate` — kein Eintrag überlebt einen Tick.
const _jobFailureMarks = [];

function _markJobFailure({ jobId, type, errorKey }) {
  const entry = { jobId: jobId != null ? String(jobId) : null, type: String(type || ''), errorKey: String(errorKey || '') };
  _jobFailureMarks.push(entry);
  setImmediate(() => {
    const i = _jobFailureMarks.indexOf(entry);
    if (i >= 0) _jobFailureMarks.splice(i, 1);
  });
}

function _consumeJobFailureMark(info) {
  const msg = String(info.message || '');
  const jobId = info.jobId != null && info.jobId !== '' ? String(info.jobId) : null;
  const idx = _jobFailureMarks.findIndex((e) =>
    e.type === String(info.job || '') && !!e.type && msg.includes(e.errorKey)
    && (!jobId || !e.jobId || jobId === e.jobId));
  if (idx < 0) return false;
  _jobFailureMarks.splice(idx, 1);
  return true;
}

/** Fehlgeschlagener Job (nicht abgebrochen) als Warnung, gruppiert nach
 *  Job-Typ + Fehler-Key. Aus routes/jobs/shared/jobs.js#failJob. Ein `logger.error`
 *  desselben Fehlers im selben Tick unterbleibt dadurch als zweites Event. */
function captureJobFailure({ type, jobId, provider, model, bookId, userEmail, errorKey, params, stack }) {
  if (!Sentry) return;
  const key = String(errorKey || 'unknown').slice(0, 300);
  _markJobFailure({ jobId, type, errorKey: key });
  Sentry.withScope((scope) => {
    scope.setFingerprint(['job-failed', String(type), messageFingerprint(key)]);
    scope.setTag('scope', String(type));
    scope.setTag('kind', 'job-failed');
    if (provider) scope.setTag('provider', String(provider));
    if (model) scope.setTag('model', String(model));
    if (bookId != null && bookId !== '') scope.setTag('book', String(bookId));
    _setUser(scope, userEmail);
    const nums = numericParams(params);
    if (nums) scope.setExtra('params', nums);
    if (stack) scope.setExtra('stack', String(stack).slice(0, 4000));
    _addTrail(scope);
    Sentry.captureMessage(`Job ${type} fehlgeschlagen: ${key}`, 'warning');
  });
}

/** Client-Report aus /telemetry/js-error, den das Browser-SDK nicht sieht
 *  (Boot vor `/config`, Service Worker, Save-Ausfall). */
function captureClientReport({ kind, level = 'error', message, source, stack, email }) {
  if (!Sentry) return;
  const msg = String(message || '').slice(0, 500);
  Sentry.withScope((scope) => {
    scope.setFingerprint(['client', String(kind), messageFingerprint(msg)]);
    scope.setTag('origin', 'client');
    scope.setTag('kind', String(kind));
    if (source) scope.setExtra('source', scrubUrl(String(source)).slice(0, 500));
    if (stack) scope.setExtra('stack', String(stack).slice(0, 4000));
    _setUser(scope, email);
    Sentry.captureMessage(msg, level);
  });
}

/** Wartet (gedeckelt) auf ausstehende Events — vor dem Prozess-Exit. */
function flush(timeoutMs = 2000) {
  return Sentry ? Sentry.flush(timeoutMs).catch(() => false) : Promise.resolve(true);
}

/** Browser-Teil von `/config`: null, solange Tracking aus ist. `userId` nur
 *  mit bekanntem User (pseudonym, siehe oben). */
function browserConfig(email = null) {
  if (!DSN) return null;
  const userId = email ? userIdFor(email) : null;
  return { dsn: DSN, environment: ENVIRONMENT, release: getVersion(), ...(userId != null ? { userId: String(userId) } : {}) };
}

/** Origin des DSN für connect-src der CSP ('' = aus oder ungültig). */
function dsnOrigin() {
  if (!DSN) return '';
  try { return new URL(DSN).origin; } catch { return ''; }
}

// Gruppier-Schlüssel für Log-Meldungen: IDs, Zahlen und Hashes variieren je
// Aufruf und würden sonst jede Zeile zu einem eigenen Issue machen.
function messageFingerprint(msg) {
  return String(msg)
    .replace(EMAIL_RE, '<email>')
    .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{8,}\b/gi, '<hex>')
    .replace(/\d+/g, '<n>')
    .slice(0, 200);
}

/** Winston-Transport (nur Level error). Einträge mit `sentry: false` sind schon
 *  als Exception gemeldet (finaler Fehler-Handler, uncaught/unhandled) und
 *  laufen hier nicht ein zweites Mal durch. Sendet um einen Tick verzögert, damit
 *  `captureJobFailure` den Fall „logger.error → failJob" als ein einziges Event
 *  erkennen kann. Kontext (Log-Spur, user, jobId, stack) hängt synchron an `info`. */
function makeWinstonTransport() {
  const Transport = require('winston-transport');
  class SentryTransport extends Transport {
    log(info, callback) {
      setImmediate(() => {
        try {
          if (Sentry && info.sentry !== false && !_consumeJobFailureMark(info)) {
            const message = String(info.message || '');
            Sentry.withScope((scope) => {
              scope.setFingerprint(['log', messageFingerprint(message)]);
              if (info.job) scope.setTag('scope', String(info.job));
              if (info.book != null && info.book !== '') scope.setTag('book', String(info.book));
              if (info.user) _setUser(scope, info.user);
              if (info.stack) scope.setExtra('stack', String(info.stack).slice(0, 4000));
              _addTrail(scope, info[LOG_TRAIL] || []);
              Sentry.captureMessage(message, 'error');
            });
          }
        } finally {
          callback();
          this.emit('logged', info);
        }
      });
    }
  }
  return new SentryTransport({ level: 'error' });
}

module.exports = {
  initSentry, isEnabled, captureRequestError, flush, browserConfig, dsnOrigin,
  makeWinstonTransport, scrubEvent, messageFingerprint, DATA_COLLECTION,
  setRequestUser, captureJobFailure, LOG_TRAIL, captureClientReport, numericParams, userIdFor, _setUserIdLookup,
};
