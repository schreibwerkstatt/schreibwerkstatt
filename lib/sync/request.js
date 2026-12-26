'use strict';
// Gemeinsamer HTTP-Kern der beiden Blog-Sync-Clients (WordPress lib/wp-client.js,
// HubSpot lib/hubspot-client.js). EINE Stelle fuer Retry, Backoff, Retry-After,
// Abbruch, Fehler-Codes und den Byte-Deckel beim Lesen — die Clients liefern nur
// den eigentlichen Fetch (`send`) und ihr Fehler-Praefix (`BLOG` | `HUBSPOT`).
//
// Fehler-Codes (Praefix P):
//   P_AUTH_FAILED / P_FORBIDDEN … laut `statusCodes` (beide: 401 → AUTH_FAILED, 403 → FORBIDDEN)
//   P_RATE_LIMIT   429, nach Ausschoepfen der Wiederholungen
//   P_UPSTREAM     5xx, nach Ausschoepfen (bzw. sofort bei nicht-idempotenten Requests)
//   P_TIMEOUT      Zeitdeckel des Fetch gerissen
//   P_FETCH_FAILED Netzfehler
//   P_HTTP_<n>     jeder andere Nicht-2xx-Status (z.B. 404)
//
// Retry nur, wo ein zweiter Versuch nichts verdoppeln kann: 429 heisst „nicht
// verarbeitet" und darf immer wiederholt werden; Netzfehler und 5xx nur bei
// idempotenten Requests. Ein Create, dessen Antwort im Netz verloren ging, ist
// drueben womoeglich angelegt — ein Retry legte den Post ein zweites Mal an.

const { readCapped, sleep } = require('../http-util');

const DEFAULT_MAX_RETRIES = 2;
const MAX_JSON_BYTES = 32 * 1024 * 1024;
const MAX_RETRY_AFTER_MS = 30_000;
const MAX_ERROR_BODY_BYTES = 64 * 1024;

function codedError(code, extra = {}) {
  const err = new Error(code);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function backoffMs(attempt) {
  return Math.min(2000, 200 * 2 ** attempt);
}

// `Retry-After` ist Sekunden ODER ein HTTP-Datum (RFC 9110 §10.2.3); Proxys
// und manche Hoster schicken das Datum. Liegt es nicht in der Zukunft, gilt
// der eigene Backoff — bzw. `fallbackMs`, wenn der Aufrufer das Fenster seines
// Anbieters kennt (HubSpot: 10 s rollierend; kuerzere Wartezeiten treffen
// dasselbe volle Fenster noch einmal).
function _retryAfterMs(res, attempt, fallbackMs = null) {
  const header = String(res.headers?.get?.('Retry-After') ?? '').trim();
  const secs = Number(header);
  if (header && Number.isFinite(secs) && secs > 0) return Math.min(MAX_RETRY_AFTER_MS, secs * 1000);
  const at = header && !Number.isFinite(secs) ? Date.parse(header) : NaN;
  if (Number.isFinite(at) && at > Date.now()) return Math.min(MAX_RETRY_AFTER_MS, at - Date.now());
  if (Number.isFinite(fallbackMs) && fallbackMs > 0) return Math.min(MAX_RETRY_AFTER_MS, fallbackMs);
  return Math.min(10_000, 500 * 2 ** attempt);
}

function _wait(ms, signal) {
  return signal ? sleep(ms, signal) : new Promise(r => setTimeout(r, ms));
}

/**
 * Fuehrt `send()` (liefert eine fetch-Response) mit Retry aus und mappt den
 * Status auf Fehler-Codes. Gibt die erfolgreiche Response zurueck.
 *
 * - `idempotent`  false → kein Retry bei Netzfehler/5xx (nur bei 429)
 * - `statusCodes` Status → Code-Suffix, z.B. `{ 401: 'AUTH_FAILED' }`
 * - `mapFetchError(err)` → Error | null: Fetch-Fehler, die NICHT wiederholt
 *   werden (SSRF-Block, Redirect-Fehler), auf einen eigenen Fehler abbilden
 * - `beforeAttempt()` z.B. das Token-Bucket des HubSpot-Clients
 * - `rateLimitFallbackMs` Wartezeit nach 429 ohne `Retry-After` (Default:
 *   eigener Backoff); Konsument: lib/hubspot-client.js
 */
async function requestWithRetry(send, {
  prefix, signal = null, idempotent = true, maxRetries = DEFAULT_MAX_RETRIES,
  statusCodes = {}, mapFetchError = null, beforeAttempt = null, rateLimitFallbackMs = null,
} = {}) {
  let attempt = 0;
  for (;;) {
    if (beforeAttempt) await beforeAttempt();
    let res;
    try {
      res = await send();
    } catch (err) {
      if (signal?.aborted) throw err;
      const mapped = mapFetchError ? mapFetchError(err) : null;
      if (mapped) throw mapped;
      if (idempotent && attempt < maxRetries) {
        attempt++;
        await _wait(backoffMs(attempt), signal);
        continue;
      }
      const suffix = err?.code === 'FETCH_TIMEOUT' ? 'TIMEOUT' : 'FETCH_FAILED';
      throw codedError(`${prefix}_${suffix}`, { cause: err });
    }

    if (res.status === 429) {
      if (attempt < maxRetries) {
        const waitMs = _retryAfterMs(res, attempt, rateLimitFallbackMs);
        attempt++;
        await _wait(waitMs, signal);
        continue;
      }
      throw codedError(`${prefix}_RATE_LIMIT`, { status: 429 });
    }
    if (res.status >= 500) {
      if (idempotent && attempt < maxRetries) {
        attempt++;
        await _wait(backoffMs(attempt), signal);
        continue;
      }
      throw codedError(`${prefix}_UPSTREAM`, { status: res.status });
    }
    const mappedSuffix = statusCodes[res.status];
    if (mappedSuffix) throw codedError(`${prefix}_${mappedSuffix}`, { status: res.status });
    if (!res.ok) {
      // Fehler-Body nur angelesen (Byte-Deckel wie readJson): er wandert ohnehin
      // nur gekuerzt ins Log, ein entgleister Remote darf hier nicht streamen.
      const text = await readCapped(res, MAX_ERROR_BODY_BYTES, { tooLargeCode: `${prefix}_RESPONSE_TOO_LARGE` })
        .then(buf => buf.toString('utf8')).catch(() => '');
      throw codedError(`${prefix}_HTTP_${res.status}`, { status: res.status, body: String(text).slice(0, 500) });
    }
    return res;
  }
}

/** JSON einer Response lesen, mit Byte-Deckel (ein entgleister Remote darf den
 *  Prozess nicht mit einer Endlos-Antwort fuellen). */
async function readJson(res, { prefix, maxBytes = MAX_JSON_BYTES } = {}) {
  let buf;
  try { buf = await readCapped(res, maxBytes, { tooLargeCode: `${prefix}_RESPONSE_TOO_LARGE` }); }
  catch (e) {
    // Der Timeout deckt auch das Body-Lesen und kommt als AbortError — ohne eigenen Code
    // hielte ihn der Job für einen Abbruch durch den User.
    if (e?.code === 'FETCH_TIMEOUT') throw codedError(`${prefix}_TIMEOUT`, { cause: e });
    throw e;
  }
  const text = buf.toString('utf8');
  if (!text.trim()) return null;
  try { return JSON.parse(text); }
  catch (e) { throw codedError(`${prefix}_INVALID_JSON`, { cause: e }); }
}

/** 404 des Remote — Post/Draft drueben geloescht. */
function isNotFound(err) {
  return err?.status === 404 || /_HTTP_404$/.test(String(err?.code || ''));
}

module.exports = {
  requestWithRetry, readJson, codedError, backoffMs, isNotFound,
  DEFAULT_MAX_RETRIES, MAX_JSON_BYTES,
  _retryAfterMs, // Unit-Test

};
