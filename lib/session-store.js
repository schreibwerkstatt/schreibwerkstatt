'use strict';
// Cookie-Session der Browser (express-session, Tabelle `sessions`).
// Token-Requests laufen daran vorbei (lib/token-session.js).

const session = require('express-session');
const SqliteStore = require('better-sqlite3-session-store')(session);

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function makeSessionMiddleware({ db, secret }) {
  const store = new SqliteStore({
    client: db,
    expired: { clear: true, intervalMs: 15 * 60 * 1000 }, // alle 15 min abgelaufene Sessions löschen
  });
  // Ohne `touch` schreibt express-session nur geänderte Sessions statt bei jeder
  // Anfrage `expire`. Verlängert werden Cookie und DB-Ablauf zusammen über
  // `cookieRenewedAt` (lib/user-activity.js) — ohne dieses Feld liefe ein aktiver
  // User SESSION_MAX_AGE_MS nach dem Login aus der Anmeldung.
  store.touch = undefined;
  // Index auf expire — Store-GC scannt `WHERE datetime('now') > datetime(expire)`.
  db.prepare('CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire)').run();
  return session({
    store,
    secret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      maxAge: SESSION_MAX_AGE_MS,
      // `'auto'` leitet `secure` aus `req.secure` ab — funktioniert dank
      // `app.set('trust proxy', 1)` hinter NGINX/Traefik via `X-Forwarded-Proto`.
      // Eliminiert die Abhängigkeit zu APP_URL beim Boot (jetzt in app_settings).
      secure: 'auto',
      httpOnly: true,
      sameSite: 'lax',
    },
  });
}

module.exports = { makeSessionMiddleware, SESSION_MAX_AGE_MS };
