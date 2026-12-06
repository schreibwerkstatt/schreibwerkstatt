'use strict';
// Zeitpunkt, den ein Client für etwas mitschickt, das er offline erzeugt und
// später nachgesendet hat (Nutzungs-Event: lib/usage-events.js, Offline-
// Zwischenstand einer Revision: lib/content-store/offline-revisions.js).
//
// Übernommen wird er nur als ISO-UTC-Zeitpunkt, nicht in der Zukunft (5 s
// Toleranz für Uhren-Rauschen) und höchstens `maxAgeMs` alt — sonst null.
// **Why:** ohne die Zeit des Ereignisses landet Offline-Arbeit auf dem Moment
// des Wiederverbindens; ohne Deckel könnte ein Client Historie erfinden.

const CLIENT_TIME_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const CLIENT_TIME_SKEW_MS = 5000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

function clientTimestamp(at, now = Date.now(), { maxAgeMs = CLIENT_TIME_MAX_AGE_MS } = {}) {
  if (typeof at !== 'string' || !ISO_RE.test(at)) return null;
  const t = Date.parse(at);
  if (!Number.isFinite(t) || t > now + CLIENT_TIME_SKEW_MS || t < now - maxAgeMs) return null;
  return new Date(t).toISOString();
}

module.exports = { clientTimestamp, CLIENT_TIME_MAX_AGE_MS };
