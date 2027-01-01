'use strict';
// Eine Anfrage mit Session-Cookie soll nicht jedes Mal in die DB schreiben, das
// Cookie eines aktiven Users muss sich aber weiter verlängern: express-session
// setzt es nur neu, wenn sich die Session geändert hat.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const Database = require('better-sqlite3');

const { bootstrap } = require('./_helpers/setup');

const MIN = 60 * 1000;
let makeSessionMiddleware, makeActivityMiddleware, createEphemeralSession;
test.before(() => {
  bootstrap();
  ({ makeSessionMiddleware } = require('../../lib/session-store'));
  ({ makeActivityMiddleware } = require('../../lib/user-activity'));
  ({ createEphemeralSession } = require('../../lib/token-session'));
});

async function startApp(t) {
  const db = new Database(':memory:');
  const env = { clock: Date.now(), seen: [], db };
  const app = express();
  // Der Store räumt per setInterval auf und hielte den Testprozess offen.
  const realInterval = global.setInterval;
  global.setInterval = (...a) => realInterval(...a).unref();
  let sessions;
  try { sessions = makeSessionMiddleware({ db, secret: 'x' }); }
  finally { global.setInterval = realInterval; }
  app.use((req, res, next) => {
    if (!req.get('x-token')) return sessions(req, res, next);
    req.session = createEphemeralSession();
    req.session.user = { email: 'a@x', via: 'device_token' };
    return next();
  });
  app.get('/login', (req, res) => { req.session.user = { email: 'a@x' }; res.end(); });
  app.get('/logout', (req, res) => req.session.destroy(() => res.end()));
  app.use(makeActivityMiddleware({
    addUserActivity() {}, touchUserLastSeen: (e) => env.seen.push(e), now: () => env.clock,
  }));
  app.get('/x', (req, res) => res.json({ email: req.session.user?.email || null }));
  db.exec(`CREATE TABLE w (n); INSERT INTO w VALUES (0);
    CREATE TRIGGER w_i AFTER INSERT ON sessions BEGIN UPDATE w SET n = n + 1; END;
    CREATE TRIGGER w_u AFTER UPDATE ON sessions BEGIN UPDATE w SET n = n + 1; END;`);
  env.writes = () => db.prepare('SELECT n FROM w').pluck().get();
  const srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  t.after(() => { srv.close(); db.close(); });
  env.get = async (path, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { headers });
    const sid = r.headers.getSetCookie().find(c => c.startsWith('connect.sid='));
    return { sid: sid || null, body: await r.text() };
  };
  env.login = async () => {
    const cookie = (await env.get('/login')).sid.split(';')[0];
    await env.get('/x', { cookie }); // erste Anfrage nach dem Login setzt die Marken
    return cookie;
  };
  return env;
}

test('Anfragen innerhalb der Stunde schreiben nicht in sessions', async (t) => {
  const env = await startApp(t);
  const cookie = await env.login();
  const before = env.writes();
  for (let i = 0; i < 20; i++) {
    env.clock += 2 * MIN;
    assert.equal(JSON.parse((await env.get('/x', { cookie })).body).email, 'a@x');
  }
  assert.equal(env.writes() - before, 0);
});

test('nach einer Stunde: Cookie und DB-Ablauf werden zusammen verlängert, genau einmal', async (t) => {
  const env = await startApp(t);
  const cookie = await env.login();
  env.db.prepare("UPDATE sessions SET expire = datetime('now', '+1 day')").run();
  const before = env.writes();
  env.clock += 61 * MIN;
  const first = await env.get('/x', { cookie });
  assert.ok(first.sid, 'aktiver User bekommt ein frisches Cookie');
  const days = (ms) => (ms - Date.now()) / 864e5;
  assert.ok(days(Date.parse(/Expires=([^;]+)/.exec(first.sid)[1])) > 6.9);
  assert.ok(days(Date.parse(env.db.prepare('SELECT expire FROM sessions').pluck().get())) > 6.9);
  assert.equal((await env.get('/x', { cookie })).sid, null);
  assert.equal(env.writes() - before, 1);
});

test('Abmelden wirkt sofort', async (t) => {
  const env = await startApp(t);
  const cookie = await env.login();
  await env.get('/logout', { cookie });
  assert.equal(JSON.parse((await env.get('/x', { cookie })).body).email, null);
});

test('zuletzt gesehen: höchstens einmal je Minute und User, auch bei Token-Anfragen', async (t) => {
  const env = await startApp(t);
  for (let i = 0; i < 10; i++) { env.clock += 1000; await env.get('/x', { 'x-token': '1' }); }
  assert.equal(env.seen.length, 1);
  env.clock += 61 * 1000;
  await env.get('/x', { 'x-token': '1' });
  assert.equal(env.seen.length, 2);
});
