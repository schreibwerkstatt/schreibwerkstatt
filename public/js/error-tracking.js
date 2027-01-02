// Fehler-Tracking der Web-App (GlitchTip/Sentry-Protokoll). Aktiv nur, wenn
// `/config` ein `errorTracking` mit DSN liefert (Server: SENTRY_DSN,
// lib/sentry.js); sonst lädt weder das SDK noch geht ein Request raus.
//
// Gemeldet werden unbehandelte Fehler und Promise-Rejections (Default-
// Integrationen des SDK), ohne Tracing, ohne Replay, ohne Release-Health-
// Sessions. Unabhängig davon meldet client-error.js weiter an
// /telemetry/js-error (Admin «JS-Fehler»). Fehler vor dem SDK-Start (Partials
// laden vor `/config`) puffert client-error.js; sie gehen nach `init` nach.
//
// Datenschutz: keine Console-Breadcrumbs (Log-Ausgaben können Text tragen),
// `DATA_COLLECTION` mit jedem Schalter aus (SDK 11 sammelt ohne Angabe alles;
// `sendDefaultPii` gibt es dort nicht mehr), wortgleich mit lib/sentry.js. Rauschen: Netz-Aussetzer, Offline, Abbrüche und
// `fetchJson`-Fehler mit Status < 500 (4xx sind Antworten, keine Bugs) fallen weg.

import { loadSentryBrowser } from './lazy-libs.js';

const NETWORK_NOISE = [
  'Failed to fetch',
  'NetworkError when attempting to fetch resource',
  'Load failed',
  'Network request failed',
  'The network connection was lost',
  'Script konnte nicht geladen werden',
  'Failed to fetch dynamically imported module',
  'Importing a module script failed',
  'error loading dynamically imported module',
];

/** Fällt das Event als Rauschen weg? (pure, testbar) */
export function isNoise(event, hint, online = true) {
  if (!online) return true;
  const ex = hint?.originalException;
  if (ex && typeof ex === 'object') {
    if (ex.name === 'AbortError') return true;
    // fetchJson (utils/net.js): status 0 = Netzfehler, 4xx = Antwort des Servers.
    if (typeof ex.status === 'number' && ex.status < 500) return true;
  }
  return false;
}

export const DATA_COLLECTION = Object.freeze({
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

let _started = false;

// Gibt die gepufferten Fehler einmal heraus und beendet das Puffern.
const takeEarlyErrors = () => window.__takeEarlyErrors?.() || [];

/** Einmal nach `/config`; still bei fehlendem DSN oder Ladefehler (offline). */
export async function initErrorTracking(cfg, load = loadSentryBrowser) {
  if (_started) return;
  if (!cfg?.dsn) { takeEarlyErrors(); return; }
  _started = true;
  try {
    const Sentry = await load();
    Sentry.init({
      dsn: cfg.dsn,
      environment: cfg.environment || 'production',
      release: cfg.release || undefined,
      // Pseudonyme app_users.id (lib/sentry.js#browserConfig), nie die E-Mail.
      initialScope: cfg.userId ? { user: { id: String(cfg.userId) } } : undefined,
      dataCollection: DATA_COLLECTION,
      ignoreErrors: NETWORK_NOISE,
      denyUrls: [/^(?:chrome|moz|safari-web)-extension:\/\//],
      integrations: (defaults) => [
        ...defaults.filter(i => i.name !== 'BrowserSession' && i.name !== 'Breadcrumbs'),
        Sentry.breadcrumbsIntegration({ console: false }),
      ],
      beforeSend: (event, hint) => (isNoise(event, hint, navigator.onLine !== false) ? null : event),
    });
    // Synchron nach init: ab hier fängt das SDK selbst, kein Fehler doppelt.
    // Filter (ignoreErrors, denyUrls, beforeSend) gelten auch hier.
    for (const err of takeEarlyErrors()) {
      Sentry.captureException(err, {
        mechanism: { type: 'early-boot', handled: false },
        captureContext: { tags: { phase: 'boot' } },
      });
    }
  } catch (_) {
    _started = false; // nächster Boot versucht es wieder
  }
}
