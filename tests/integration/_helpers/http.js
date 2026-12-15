'use strict';
// HTTP-Gerüst der Integrationstests: Express-App mit Session-Attrappe, Router
// per Callback, Port 0, dazu ein `api()`, das Status + JSON + Text liefert.
//
//   const srv = await startApp({ user: ME, mount: (app) => {
//     app.use('/figures', require('../../routes/figures'));
//   } });
//   const r = await srv.api('POST', '/figures/…', { … });          // als srv.user
//   const r2 = await srv.api('GET', '/figures/…', null, { as: OTHER });
//   srv.user = null;                                                // 401-Fälle
//   test.after(() => srv.close());
//
// Session: `req.session = { user: { email, ...srv.sessionExtra } }`, ohne
// Benutzer `{}`. `{ as }` gilt nur für diesen Request (Header `x-test-user`,
// leerer Wert = abgemeldet) und lässt `srv.user` unverändert. Wer eine ganz
// eigene Session braucht (Device-Token-Felder aus einem Header o.ä.), übergibt
// `session: (req, srv) => ({ … })`.
//
// Echte Auth-Kette der nativen Clients: _helpers/contract-app.js, nicht hier.

const express = require('express');

const AS_HEADER = 'x-test-user';

function _defaultSession(req, srv) {
  const hdr = req.headers[AS_HEADER];
  const email = hdr !== undefined ? hdr : srv.user;
  return email ? { user: { email, ...(srv.sessionExtra || {}) } } : {};
}

async function startApp({ user = null, sessionExtra = null, session = _defaultSession, mount } = {}) {
  const srv = { user, sessionExtra, baseUrl: null, server: null };
  const app = express();
  app.use((req, _res, next) => { req.session = session(req, srv); next(); });
  if (mount) mount(app);

  await new Promise((resolve, reject) => {
    srv.server = app.listen(0, '127.0.0.1', () => {
      srv.baseUrl = `http://127.0.0.1:${srv.server.address().port}`;
      resolve();
    });
    srv.server.on('error', reject);
  });

  srv.app = app;
  srv.close = () => new Promise((resolve) => {
    if (!srv.server) return resolve();
    srv.server.close(() => resolve());
    srv.server.closeAllConnections?.();
  });

  // body: Objekt → JSON; Buffer/String → unverändert (Content-Type über headers).
  // `signal` bricht den Request ab (Client-Abbruch-Tests) — der Aufruf wirft dann.
  // Antwort: { status, json, text, buf, headers, res } — json ist null, wenn der Body
  // kein JSON ist; text immer gesetzt.
  srv.api = async (method, path, body, { as, headers = {}, redirect = 'manual', signal } = {}) => {
    const h = { ...headers };
    if (as !== undefined) h[AS_HEADER] = as || '';
    let payload;
    if (body !== undefined && body !== null) {
      if (Buffer.isBuffer(body) || typeof body === 'string') payload = body;
      else {
        payload = JSON.stringify(body);
        if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
      }
    }
    const res = await fetch(srv.baseUrl + path, { method, headers: h, body: payload, redirect, signal });
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let json = null;
    try { json = JSON.parse(text); } catch (_) { /* kein JSON */ }
    return { status: res.status, json, text, buf, headers: res.headers, res };
  };

  return srv;
}

module.exports = { startApp, AS_HEADER };
