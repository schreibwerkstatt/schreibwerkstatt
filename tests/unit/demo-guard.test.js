'use strict';
// Grenzen des oeffentlichen Demo-Kontos: lib/demo-guard.js (Verbindungen, Uploads,
// Warteschlange) plus die Stellen, an denen es Mails ausloest oder IPs liest.
// Jede Grenze wird auch fuer ein normales Konto geprueft — dort darf sie nie greifen.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('demo-guard');
require('../../db/schema');
const { db } = require('../../db/connection');
const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');
const deviceTokens = require('../../db/device-tokens');
const mailer = require('../../lib/mailer');
const notify = require('../../lib/notify');
const { jobs, jobQueue } = require('../../routes/jobs/shared/state');

const DEMO = 'demo@x.test';
const USER = 'autorin@x.test';
process.env.DEMO_EMAIL = DEMO;
process.env.DEMO_PASSWORD = 'pw';
delete process.env.ADMIN_EMAIL;
appUsers.createUser({ email: DEMO, displayName: 'Demo' });
appUsers.createUser({ email: USER, displayName: 'Autorin' });

const { demoGuard, MAX_QUEUED, MAX_UPLOAD_BYTES, MAX_PARALLEL_UPLOADS } = require('../../lib/demo-guard');

const held = []; // offene Antworten von /hold
const app = express();
app.use((req, _res, next) => { req.session = { user: { email: req.headers['x-user'] } }; next(); });
app.use(demoGuard());
app.use('/me', require('../../routes/usersettings'));
app.use('/books', require('../../routes/book-access'));
app.post('/hold', (_req, res) => held.push(res));
app.use((_req, res) => res.json({ passed: true }));

let server;
test.before(async () => {
  server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
});
test.after(() => { server.closeAllConnections(); server.close(); delete process.env.DEMO_EMAIL; delete process.env.DEMO_PASSWORD; });

function request(method, url, { user = DEMO, headers = {}, body = null, open = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, host: '127.0.0.1', method, path: url,
      headers: { 'x-user': user, ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let s = '';
      res.on('data', d => { s += d; });
      res.on('end', () => resolve({ status: res.statusCode, json: s ? JSON.parse(s) : null }));
    });
    req.on('error', reject);
    // `open`: nur die Kopfzeilen senden — der Guard muss antworten, bevor ein Body ankommt.
    if (open) req.flushHeaders(); else req.end(body ? JSON.stringify(body) : undefined);
    if (open === 'hold') resolve(req);
  });
}

test('Verbindungen: Demo darf keine Zugangsdaten hinterlegen, auch nicht ueber andere Schreibweise', async () => {
  for (const [m, url] of [
    ['POST', '/blog/1/test'], ['POST', '/blog/1/connect'], ['POST', '/BLOG/1/connect'],
    ['POST', '/hubspot/1/test'], ['POST', '/hubspot/1/connect'], ['PUT', '/HubSpot/1/default-cta'],
    ['PUT', '/me/ai-access'],
  ]) {
    const r = await request(m, url);
    assert.equal(r.status, 403, `${m} ${url}`);
    assert.equal(r.json.error_code, 'DEMO_RESTRICTED');
    assert.equal((await request(m, url, { user: USER })).json.passed, true, `normales Konto: ${m} ${url}`);
  }
  assert.equal((await request('GET', '/blog/1/status')).json.passed, true, 'Lesen bleibt offen');
  assert.equal((await request('DELETE', '/blog/1')).json.passed, true, 'Trennen bleibt offen');
});

test('Uploads: zu gross oder ohne Laengenangabe → 413 vor dem Einlesen', async () => {
  const big = { 'content-length': String(MAX_UPLOAD_BYTES + 1) };
  const r = await request('POST', '/jobs/book-import', { headers: big, open: true });
  assert.equal(r.status, 413);
  assert.equal(r.json.error_code, 'DEMO_UPLOAD_TOO_LARGE');
  assert.equal(r.json.params.mb, MAX_UPLOAD_BYTES / 1024 / 1024);
  const chunked = await request('POST', '/jobs/book-import', { headers: { 'transfer-encoding': 'chunked' }, open: true });
  assert.equal(chunked.status, 413);
  assert.equal((await request('POST', '/x', { user: USER, headers: big, open: true })).json.passed, true);
});

test('Uploads: hoechstens MAX_PARALLEL_UPLOADS grosse gleichzeitig, danach wieder frei', async () => {
  const headers = { 'content-length': String(5 * 1024 * 1024) };
  const open = [];
  for (let i = 0; i < MAX_PARALLEL_UPLOADS; i++) open.push(await request('POST', '/hold', { headers, open: 'hold' }));
  while (held.length < MAX_PARALLEL_UPLOADS) await new Promise(r => setTimeout(r, 5));
  const r = await request('POST', '/x', { headers, open: true });
  assert.equal(r.status, 429);
  assert.equal(r.json.error_code, 'DEMO_BUSY');
  assert.equal((await request('POST', '/x', { body: { a: 1 } })).json.passed, true, 'kleine Requests laufen weiter');
  // Ein abgebrochener Upload gibt seinen Platz frei (kein haengender Zaehler).
  open.forEach(q => { q.on('error', () => {}); q.destroy(); });
  let after;
  for (let i = 0; i < 100; i++) {
    after = await request('POST', '/x', { headers, open: true });
    if (after.status === 200) break;
    await new Promise(res => setTimeout(res, 5));
  }
  assert.equal(after.json.passed, true);
});

test('Warteschlange: ab MAX_QUEUED wartenden Demo-Jobs → 429, andere Konten unberuehrt', async () => {
  const add = (id, userEmail) => { jobs.set(id, { id, userEmail, status: 'queued' }); jobQueue.push({ jobId: id }); };
  try {
    for (let i = 0; i < MAX_QUEUED; i++) add(`u${i}`, USER);
    for (let i = 0; i < MAX_QUEUED - 1; i++) add(`d${i}`, DEMO);
    assert.equal((await request('POST', '/jobs/check')).json.passed, true, 'fremde Jobs zaehlen nicht mit');
    add('letzter', DEMO);
    const r = await request('POST', '/jobs/check');
    assert.equal(r.status, 429);
    assert.equal(r.json.error_code, 'DEMO_BUSY');
    assert.equal((await request('GET', '/jobs/queue')).json.passed, true, 'Status bleibt lesbar');
    assert.equal((await request('DELETE', '/jobs/d1')).json.passed, true, 'Abbrechen bleibt moeglich');
    assert.equal((await request('POST', '/jobs/check', { user: USER })).json.passed, true);
  } finally { jobs.clear(); jobQueue.length = 0; }
});

test('Mails: Antworten des Demo-Kontos gehen nicht an fremde Adressen', async () => {
  const sent = [];
  const orig = mailer.send;
  mailer.send = async (o) => { sent.push(o); return { sent: true }; };
  try {
    const link = { token: 't', kind: 'book', owner_email: DEMO, book_id: null };
    const root = { id: 1, reader_email: 'opfer@example.org' };
    notify._resetThrottleForTests();
    await notify.maybeNotifyReaderReply(link, { author_email: DEMO, body: 'Klick hier' }, root);
    assert.equal(sent.length, 0);
    await notify.maybeNotifyReaderReply({ ...link, owner_email: USER }, { author_email: USER, body: 'Danke' }, root);
    assert.equal(sent.length, 1, 'normales Konto benachrichtigt weiter');
  } finally { mailer.send = orig; }
});

test('Mails: Buchfreigabe durch das Demo-Konto verschickt keine Nachricht', async () => {
  const sent = [];
  const orig = mailer.send;
  mailer.send = async (o) => { sent.push(o); return { sent: true }; };
  try {
    for (const [owner, target, expected] of [[DEMO, USER, 0], [USER, DEMO, 1]]) {
      const id = db.prepare("INSERT INTO books (name, created_at, updated_at) VALUES ('B', '2026-01-01', '2026-01-01')").run().lastInsertRowid;
      bookAccess.grantAccess(id, owner, 'owner', owner);
      const r = await request('POST', `/books/${id}/share`, { user: owner, body: { email: target, role: 'viewer' } });
      assert.equal(r.status, 200);
      assert.equal(sent.length, expected);
    }
  } finally { mailer.send = orig; }
});

test('Mails: an die Demo-Adresse geht nichts (kein Postfach)', async () => {
  assert.equal((await mailer.send({ to: DEMO, template: 'book-shared' })).reason, 'demo-account');
  assert.notEqual((await mailer.send({ to: USER, template: 'book-shared' })).reason, 'demo-account');
});

test('Geraeteliste: das geteilte Konto sieht keine IP-Adressen', async () => {
  for (const email of [DEMO, USER]) {
    deviceTokens.createDeviceToken({ userEmail: email, deviceName: 'Mac' });
    db.prepare("UPDATE device_tokens SET last_used_ip = '203.0.113.7' WHERE user_email = ?").run(email);
  }
  assert.equal((await request('GET', '/me/device-tokens')).json.tokens[0].last_used_ip, null);
  assert.equal((await request('GET', '/me/device-tokens', { user: USER })).json.tokens[0].last_used_ip, '203.0.113.7');
});

test('server.js haengt den Guard hinter die Anmeldung und vor alle geschuetzten Router', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  const at = s => { const i = src.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('app.use(deviceScopeGate)') < at("require('./lib/demo-guard')"));
  assert.ok(at("require('./lib/demo-guard')") < at('app.use(proxiesRouter)'));
});
