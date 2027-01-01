'use strict';
// Aktive Zeit pro (User, Tag) → `user_activity`.
//
// Gezählt wird die Lücke zwischen zwei Aktivitäts-Signalen DESSELBEN USERS,
// solange sie unter ACTIVITY_GAP_MS liegt. Zwei Invarianten:
//
// A) Pro User, nicht pro Session. Jedes Gerät und jeder Tab hat eine eigene
//    Session; pro Session gezählt, summieren drei offene Geräte dieselbe
//    Wall-Clock dreifach (Tage mit 45 h). Der Zeitstempel liegt darum in einer
//    prozesslokalen Map über die E-Mail.
// B) Nur bewusste Nutzung zählt. Ein offener Tab pollt Jobs, Presence und
//    Event-Stream auch ohne Menschen davor. Als Signal gilt:
//      - Browser: Header `X-User-Active: 1`, den der fetch-Wrapper nur setzt,
//        wenn der Tab sichtbar ist und kürzlich eine Eingabe kam
//        (public/js/app/boot/user-active.js);
//      - native Clients (Device-Token, senden den Header nicht): schreibende
//        Requests — gespeichert wird nur, was jemand tippt.

const logger = require('../logger');
const { setRequestUser } = require('./sentry');
const { setSessionFingerprintCookie } = require('./session-fingerprint');

const LAST_SEEN_THROTTLE_MS = 60 * 1000;
const SESSION_RENEW_MS = 60 * 60 * 1000;
const ACTIVITY_GAP_MS = 5 * 60 * 1000;
const ACTIVE_HEADER = 'x-user-active';

function requestSignalsActivity(req) {
  if (req.get?.(ACTIVE_HEADER) === '1') return true;
  const viaToken = req.session?.user?.via === 'device_token';
  return viaToken && req.method !== 'GET' && req.method !== 'HEAD';
}

/**
 * Liefert `record(email, nowMs)`: bucht die Lücke seit dem letzten Signal des
 * Users über `add(email, seconds, nowIso)`, falls sie unter dem Gap liegt.
 */
function makeActivityCounter({ add, gapMs = ACTIVITY_GAP_MS }) {
  const lastByUser = new Map();
  return function record(email, now) {
    const last = lastByUser.get(email);
    lastByUser.set(email, now);
    if (last == null) return;
    const delta = now - last;
    if (delta > 0 && delta < gapMs) add(email, delta / 1000, new Date(now).toISOString());
  };
}

/** Liefert `record(email, nowMs)`: ruft `touch(email, iso)` höchstens einmal je
 *  Intervall und User. Im Speicher statt in der Session, denn Token-Anfragen
 *  haben je Request eine neue Session (lib/token-session.js). */
function makeLastSeenThrottle({ touch, intervalMs = LAST_SEEN_THROTTLE_MS }) {
  const lastByUser = new Map();
  return function record(email, now) {
    if (now - (lastByUser.get(email) || 0) <= intervalMs) return;
    lastByUser.set(email, now);
    touch(email, new Date(now).toISOString());
  };
}

/** Express-Middleware hinter dem Auth-Guard: bucht aktive Zeit, «zuletzt gesehen»
 *  setzt den Sitzungs-Fingerprint und verlängert die Session. `now` ist für Tests injizierbar. */
function makeActivityMiddleware({ addUserActivity, touchUserLastSeen, now: clock = Date.now }) {
  const recordUserActivity = makeActivityCounter({ add: addUserActivity });
  const recordLastSeen = makeLastSeenThrottle({ touch: touchUserLastSeen });
  return function activityMiddleware(req, res, next) {
    const email = req.session?.user?.email;
    if (!email) return next();
    setRequestUser(email); // pseudonyme ID, aus ohne SENTRY_DSN
    const now = clock();
    if (requestSignalsActivity(req)) {
      try { recordUserActivity(email, now); }
      catch (e) { logger.warn('addUserActivity: ' + e.message); }
    }
    if (!req.session.loginAt) req.session.loginAt = now; // Fallback für Sessions aus Zeit vor diesem Feature
    // Rueckfall fuer den Sitzungs-Fingerprint (lib/session-fingerprint.js): die
    // Login-Antworten setzen ihn selbst, hier bekommt ihn jede Session, die es
    // schon vor diesem Cookie gab. Setzt nur bei Abweichung, also einmal.
    setSessionFingerprintCookie(req, res);
    try { recordLastSeen(email, now); }
    catch (e) { logger.warn('touchUserLastSeen: ' + e.message); }
    // Die Änderung selbst ist der Zweck: nur eine geänderte Session bekommt ein
    // neues Cookie und einen neuen Ablauf (lib/session-store.js).
    if (now - (req.session.cookieRenewedAt || 0) > SESSION_RENEW_MS) req.session.cookieRenewedAt = now;
    next();
  };
}

module.exports = { requestSignalsActivity, makeActivityCounter, makeActivityMiddleware, ACTIVITY_GAP_MS };
