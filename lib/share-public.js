'use strict';
// Gemeinsamer Vorspann der OEFFENTLICHEN Share-Routen (ohne Session) und die
// Signatur der viewId.
//
// publicLink(req, res, mode): Token pruefen, Link laden, Buch-Kontext fuers Log
// setzen, Lebensdauer pruefen (isExpired: widerrufen, Ersteller ohne Rolle,
// abgelaufen). Liefert den Link oder null — dann ist die Antwort bereits raus.
// Der Modus bestimmt nur die Form dieser Antwort:
//   json   → 404 NOT_FOUND / 410 GONE (Kommentare, Threads, Fazit, Review)
//   html   → 404 / 410 / 429 als Seite (Leseansicht)
//   image  → 404 in beiden Faellen (Bild-Stream; kein Lebensdauer-Orakel)
//   beacon → 204 in beiden Faellen (sendBeacon liest keine Antwort)
//   tts    → 404 NOT_FOUND in beiden Faellen (Vorlese-Kern stoppt bei 404)
//
// ipHashOf / withinLimit / readerTokenOf: Drossel und Leser-Identitaet derselben
// Routen. withinLimit antwortet bei Ueberschreitung selbst mit 429 + Retry-After
// (Form je `mode`) und liefert false.
//
// viewId: share_views.id ist fortlaufend. Ohne Signatur koennte jeder, der
// einen Link kennt, Verweildauer und Lesetiefe FREMDER Aufrufe desselben Links
// aufs Maximum setzen. Der Reader bekommt darum `<id>.<hmac>` in #share-config;
// die Beacons nehmen nur einen Schluessel an, dessen HMAC ueber (id, token)
// stimmt. Schluesselmaterial aus SESSION_SECRET (ueberlebt Neustarts, damit
// offene Seiten weiter melden), ohne es pro Prozess zufaellig.

const crypto = require('crypto');
const shareLinks = require('../db/share-links');
const { setContext } = require('./log-context');
const rateLimit = require('./share-ratelimit');
const { clientIp } = require('./client-ip.js');
const logger = require('../logger');
const { TOKEN_RE, READER_TOKEN_RE, isExpired, renderGone } = require('./share-helpers');

const RESPONSES = {
  json: {
    missing: (res) => res.status(404).json({ error_code: 'NOT_FOUND' }),
    gone: (res) => res.status(410).json({ error_code: 'GONE' }),
    limited: (res, rl) => res.status(429).json({ error_code: 'RATE_LIMITED', retry_after: rl.retryAfterSec }),
  },
  html: {
    missing: (res, req) => renderGone(req, res, 'missing'),
    gone: (res, kind, req) => renderGone(req, res, kind),
    limited: (res, rl, req) => renderGone(req, res, 'busy'),
  },
  image: {
    missing: (res) => res.status(404).type('html').send('Not found'),
    gone: (res) => res.status(404).type('html').send('Not found'),
    limited: (res) => res.status(429).type('text').send('Too many requests'),
  },
  beacon: {
    missing: (res) => res.sendStatus(204),
    gone: (res) => res.sendStatus(204),
    limited: (res) => res.sendStatus(204),
  },
  tts: {
    missing: (res) => res.status(404).json({ error_code: 'NOT_FOUND', error: 'not_found' }),
    gone: (res) => res.status(404).json({ error_code: 'NOT_FOUND', error: 'not_found' }),
    limited: (res) => res.status(429).json({ error_code: 'TTS_RATE_LIMITED', error: 'tts_rate_limited' }),
  },
};

function publicLink(req, res, mode = 'json', { onGone } = {}) {
  const R = RESPONSES[mode] || RESPONSES.json;
  const token = String(req.params.token || '');
  if (!TOKEN_RE.test(token)) { R.missing(res, req); return null; }
  const link = shareLinks.getShareLinkByToken(token);
  if (!link) { R.missing(res, req); return null; }
  setContext({ book: link.book_id });
  const gone = isExpired(link);
  if (gone) {
    if (onGone) onGone(gone, link);
    R.gone(res, gone, req);
    return null;
  }
  return link;
}

/** Gehashte Client-Adresse: Schluessel der Drosseln, nie die rohe IP. */
function ipHashOf(req) {
  return rateLimit.hashIp(clientIp(req) || '');
}

/** `rl` = Ergebnis eines Limiters. false = 429 (Form je mode) ist raus. */
function withinLimit(req, res, rl, { mode = 'json', label = null } = {}) {
  if (rl.allowed) return true;
  if (label) logger.warn(`[share/${label}] rate-limit token=${String(req.params.token || '').slice(0, 8)} ipHash=${ipHashOf(req)}`);
  if (mode !== 'beacon') res.setHeader('Retry-After', String(rl.retryAfterSec));
  RESPONSES[mode].limited(res, rl, req);
  return false;
}

/** Leser-Self-Service: eine gemeinsame Drossel fuer alle Aktionen eines Links. */
function actionAllowed(req, res, token) {
  return withinLimit(req, res, rateLimit.checkAction(token, ipHashOf(req)));
}

/** Gueltiges reader_token des Browsers oder null. */
function readerTokenOf(v) {
  const s = String(v || '').trim();
  return READER_TOKEN_RE.test(s) ? s : null;
}

let _key = null;
function _viewKey() {
  if (_key) return _key;
  const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  _key = crypto.createHmac('sha256', secret).update('share-view-id').digest();
  return _key;
}

function _sig(id, token) {
  return crypto.createHmac('sha256', _viewKey()).update(`${id}:${token}`).digest('hex').slice(0, 20);
}

/** viewId fuer #share-config: `<id>.<sig>`; null bleibt null. */
function signViewId(id, token) {
  if (id == null) return null;
  return `${id}.${_sig(id, token)}`;
}

/** Signierten Schluessel pruefen → numerische view_id oder null. */
function verifyViewId(key, token) {
  const m = /^(\d{1,15})\.([0-9a-f]{20})$/.exec(String(key || ''));
  if (!m) return null;
  const id = Number(m[1]);
  const want = Buffer.from(_sig(id, token));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return id;
}

module.exports = { publicLink, ipHashOf, withinLimit, actionAllowed, readerTokenOf, signViewId, verifyViewId };
