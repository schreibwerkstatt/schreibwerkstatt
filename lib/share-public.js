'use strict';
// Gemeinsamer Vorspann der OEFFENTLICHEN Share-Routen (ohne Session) und die
// Signatur der viewId.
//
// publicLink(req, res, mode): Token pruefen, Link laden, Buch-Kontext fuers Log
// setzen, Lebensdauer pruefen (isExpired: widerrufen, Ersteller ohne Rolle,
// abgelaufen). Liefert den Link oder null — dann ist die Antwort bereits raus.
// Der Modus bestimmt nur die Form dieser Antwort:
//   json   → 404 NOT_FOUND / 410 GONE (Kommentare, Threads, Fazit, Review)
//   html   → 404 «Not found» / 410-Seite (Leseansicht)
//   image  → 404 in beiden Faellen (Bild-Stream; kein Lebensdauer-Orakel)
//   beacon → 204 in beiden Faellen (sendBeacon liest keine Antwort)
//   tts    → 404 NOT_FOUND in beiden Faellen (Vorlese-Kern stoppt bei 404)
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
const { TOKEN_RE, isExpired, renderGone } = require('./share-helpers');

const RESPONSES = {
  json: {
    missing: (res) => res.status(404).json({ error_code: 'NOT_FOUND' }),
    gone: (res) => res.status(410).json({ error_code: 'GONE' }),
  },
  html: {
    missing: (res) => res.status(404).type('html').send('Not found'),
    gone: (res, kind, req) => renderGone(req, res, kind),
  },
  image: {
    missing: (res) => res.status(404).type('html').send('Not found'),
    gone: (res) => res.status(404).type('html').send('Not found'),
  },
  beacon: {
    missing: (res) => res.sendStatus(204),
    gone: (res) => res.sendStatus(204),
  },
  tts: {
    missing: (res) => res.status(404).json({ error_code: 'NOT_FOUND', error: 'not_found' }),
    gone: (res) => res.status(404).json({ error_code: 'NOT_FOUND', error: 'not_found' }),
  },
};

function publicLink(req, res, mode = 'json', { onGone } = {}) {
  const R = RESPONSES[mode] || RESPONSES.json;
  const token = String(req.params.token || '');
  if (!TOKEN_RE.test(token)) { R.missing(res); return null; }
  const link = shareLinks.getShareLinkByToken(token);
  if (!link) { R.missing(res); return null; }
  setContext({ book: link.book_id });
  const gone = isExpired(link);
  if (gone) {
    if (onGone) onGone(gone, link);
    R.gone(res, gone, req);
    return null;
  }
  return link;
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

module.exports = { publicLink, signViewId, verifyViewId };
