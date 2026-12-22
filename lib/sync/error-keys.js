'use strict';
// Fehler-Codes beider Blog-Syncs (Praefix `BLOG` | `HUBSPOT`) → i18n-Keys
// `<key>.error.<CODE>`. EINE Stelle fuer jeden Sync-Job: Push
// (routes/jobs/sync/push.js), Abgleich (reconcile.js), Import/Pull/Neu-Einlesen
// und Bilder-Nachzug (routes/jobs/blog-sync.js, routes/jobs/hubspot-sync.js).
// Jobs gehen ueber
// routes/jobs/sync/push.js#failSyncJob, das `syncErrorI18n` benutzt.
// Ohne Mapping zeigte der Toast den nackten Code.
//
// Adapter-Felder: `key`, `prefix`, `pushErrorKeys[]` (Push), optional
// `errorKeys[]` (weitere Codes mit eigenem Text).

/** i18n-Key eines Sync-Fehlers ausserhalb des Pushs (Abgleich, Import, Pull):
 *  `<key>.error.<CODE>` fuer die Codes, die beide Anbieter mit Text fuehren
 *  (Transport, Anmeldung, Verbindung), sonst `fallback` (z.B.
 *  `BLOG_RECONCILE_FAILED`). Ohne Mapping zeigte der Toast den nackten Code. */
const COMMON_ERROR_SUFFIXES = [
  'AUTH_FAILED', 'FORBIDDEN', 'RATE_LIMIT', 'UPSTREAM', 'TIMEOUT', 'FETCH_FAILED',
  'INVALID_JSON', 'RESPONSE_TOO_LARGE', 'NOT_CONNECTED', 'REQUIRES_BLOG_TYPE', 'SYNC_RUNNING',
  // Push: Abschnitt traegt noch einen Bildplatzhalter (lib/sync/img-placeholder.js).
  'PUBLISH_IMG_PLACEHOLDER',
];
/** Wie `errorKey`, aber mit Parametern: `<P>_HTTP_<n>` (jeder andere Status
 *  des Remote) → `<key>.error.<P>_HTTP` mit `{ status }`. Ohne `fallback`
 *  liefert ein Code ohne eigenen Text null. Konsumenten: Abgleich
 *  (reconcile.js), HubSpot-Import und -Bilder-Nachzug. */
function errorI18n(provider, code, fallback) {
  const P = provider.prefix;
  const c = String(code || '');
  const known = new Set([
    ...(provider.pushErrorKeys || []), ...(provider.errorKeys || []),
    ...COMMON_ERROR_SUFFIXES.map(x => `${P}_${x}`),
  ]);
  if (known.has(c)) return { key: `${provider.key}.error.${c}`, params: null };
  if (c.startsWith(`${P}_HTTP_`) && /^\d{3}$/.test(c.slice(P.length + 6))) {
    return { key: `${provider.key}.error.${P}_HTTP`, params: { status: c.slice(P.length + 6) } };
  }
  if (!fallback) return null;
  return { key: `${provider.key}.error.${fallback}`, params: null };
}
function errorKey(provider, code, fallback) {
  return errorI18n(provider, code, fallback).key;
}

/** Push-Fehler eines Abschnitts: wie `errorI18n`, Fallback `<P>_PUSH_FAILED`. */
function pushErrorI18n(provider, code) {
  return errorI18n(provider, code, `${provider.prefix}_PUSH_FAILED`);
}
function pushErrorKey(provider, code) {
  return pushErrorI18n(provider, code).key;
}

/** Fehler-Objekt eines Sync-Jobs → `{ key, params }` fuer failJob. Wie
 *  `errorI18n(provider, err.code, fallback)`; eine Weiterleitung mit bekanntem
 *  Ziel (`<P>_REDIRECT` + `err.location`) wird `<key>.error.<P>_REDIRECT_TO`
 *  mit `{ location }` — der Toast nennt dann die vermutlich richtige Adresse. */
function syncErrorI18n(provider, err, fallback) {
  const code = err?.code;
  if (code === `${provider.prefix}_REDIRECT` && err?.location) {
    return { key: `${provider.key}.error.${code}_TO`, params: { location: err.location } };
  }
  return errorI18n(provider, code, fallback);
}

module.exports = { pushErrorKey, pushErrorI18n, errorKey, errorI18n, syncErrorI18n, COMMON_ERROR_SUFFIXES };
