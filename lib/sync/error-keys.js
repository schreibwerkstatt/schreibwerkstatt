'use strict';
// Fehler-Codes beider Blog-Syncs (Praefix `BLOG` | `HUBSPOT`) → i18n-Keys
// `<key>.error.<CODE>`. EINE Stelle fuer Push (routes/jobs/sync/push.js),
// Abgleich (reconcile.js), HubSpot-Import und -Bilder-Nachzug
// (routes/jobs/hubspot-sync.js, lib/sync/providers/hubspot.js#importErrorI18n).
// Ohne Mapping zeigte der Toast den nackten Code.
//
// Adapter-Felder: `key`, `prefix`, `pushErrorKeys[]` (Push), optional
// `errorKeys[]` (weitere Codes mit eigenem Text).

function pushErrorKey(provider, code) {
  const known = new Set(provider.pushErrorKeys);
  return `${provider.key}.error.${known.has(code) ? code : `${provider.prefix}_PUSH_FAILED`}`;
}

/** i18n-Key eines Sync-Fehlers ausserhalb des Pushs (Abgleich, Import, Pull):
 *  `<key>.error.<CODE>` fuer die Codes, die beide Anbieter mit Text fuehren
 *  (Transport, Anmeldung, Verbindung), sonst `fallback` (z.B.
 *  `BLOG_RECONCILE_FAILED`). Ohne Mapping zeigte der Toast den nackten Code. */
const COMMON_ERROR_SUFFIXES = [
  'AUTH_FAILED', 'FORBIDDEN', 'RATE_LIMIT', 'UPSTREAM', 'TIMEOUT', 'FETCH_FAILED',
  'INVALID_JSON', 'RESPONSE_TOO_LARGE', 'NOT_CONNECTED', 'REQUIRES_BLOG_TYPE', 'SYNC_RUNNING',
];
/** Wie `errorKey`, aber mit Parametern: `<P>_HTTP_<n>` (jeder andere Status
 *  des Remote) → `<key>.error.<P>_HTTP` mit `{ status }`. Konsumenten: Abgleich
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
  return { key: `${provider.key}.error.${fallback}`, params: null };
}
function errorKey(provider, code, fallback) {
  return errorI18n(provider, code, fallback).key;
}

module.exports = { pushErrorKey, errorKey, errorI18n, COMMON_ERROR_SUFFIXES };
