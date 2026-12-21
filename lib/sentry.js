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

const { getVersion } = require('./version');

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
    Sentry.captureException(err instanceof Error ? err : new Error(String(err?.message || err)));
  });
}

/** Wartet (gedeckelt) auf ausstehende Events — vor dem Prozess-Exit. */
function flush(timeoutMs = 2000) {
  return Sentry ? Sentry.flush(timeoutMs).catch(() => false) : Promise.resolve(true);
}

/** Browser-Teil von `/config`: null, solange Tracking aus ist. */
function browserConfig() {
  if (!DSN) return null;
  return { dsn: DSN, environment: ENVIRONMENT, release: getVersion() };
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
 *  laufen hier nicht ein zweites Mal durch. */
function makeWinstonTransport() {
  const Transport = require('winston-transport');
  class SentryTransport extends Transport {
    log(info, callback) {
      setImmediate(() => this.emit('logged', info));
      if (Sentry && info.sentry !== false) {
        const message = String(info.message || '');
        Sentry.withScope((scope) => {
          scope.setFingerprint(['log', messageFingerprint(message)]);
          if (info.job) scope.setTag('scope', String(info.job));
          if (info.book != null && info.book !== '') scope.setTag('book', String(info.book));
          if (info.stack) scope.setExtra('stack', String(info.stack).slice(0, 4000));
          Sentry.captureMessage(message, 'error');
        });
      }
      callback();
    }
  }
  return new SentryTransport({ level: 'error' });
}

module.exports = {
  initSentry, isEnabled, captureRequestError, flush, browserConfig, dsnOrigin,
  makeWinstonTransport, scrubEvent, messageFingerprint, DATA_COLLECTION,
};
