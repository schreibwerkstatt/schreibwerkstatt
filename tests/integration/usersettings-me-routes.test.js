'use strict';
// Integration: /me-Routen ausserhalb des Profil-Formulars — Selbst-Einladung
// (routes/usersettings/invite.js), Audit-Event (routes/usersettings.js#/event),
// Region ohne Sprache (PATCH /me/settings), Deckel der Geräte-Tokens
// (routes/usersettings/device-tokens.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

const ME = 'inv-me@test.dev';
const OTHER = 'inv-other@test.dev';
const NO_INVITE = 'inv-blocked@test.dev';

let db; let srv; let appUsers; let mailer; let logger;
let mailCalls = [];
let mailResult = { sent: true };

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  appUsers = require('../../db/app-users');
  mailer = require('../../lib/mailer');
  logger = require('../../logger');
  for (const u of [ME, OTHER, NO_INVITE]) {
    db.prepare("INSERT OR IGNORE INTO app_users (email, display_name, status) VALUES (?, ?, 'active')").run(u, 'Name ' + u);
  }
  db.prepare('UPDATE app_users SET can_invite_users = 1 WHERE email IN (?, ?)').run(ME, OTHER);
  db.prepare('UPDATE app_users SET can_invite_users = 0 WHERE email = ?').run(NO_INVITE);
  // Mailer gestubbt: der Test prüft, DASS die Route versendet, nicht den Versand.
  mailer.send = async (args) => { mailCalls.push(args); return mailResult; };

  srv = await startApp({
    user: ME,
    mount: (app) => { app.use('/me', require('../../routes/usersettings')); },
  });
});

test.after(() => srv.close());
test.beforeEach(() => { mailCalls = []; mailResult = { sent: true }; });

test('Selbst-Einladung verschickt die Mail und liefert den Link', async () => {
  const r = await srv.api('POST', '/me/invite', { email: '  Neu@Example.CH ' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.mail.sent, true);
  assert.match(r.json.inviteUrl, /\/invite\//);
  assert.equal(mailCalls.length, 1);
  assert.equal(mailCalls[0].to, 'neu@example.ch');
  assert.equal(mailCalls[0].template, 'invite');
  assert.equal(r.json.invite.global_role, 'user');
});

test('Ohne Mailer: Einladung steht, Antwort sagt mail.sent=false samt Link', async () => {
  mailResult = { sent: false, reason: 'devmode-disabled' };
  const r = await srv.api('POST', '/me/invite', { email: 'ohne-mail@example.ch' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.mail.sent, false);
  assert.equal(r.json.mail.reason, 'devmode-disabled');
  assert.match(r.json.inviteUrl, /\/invite\//);
});

test('Erneut einladen derselben Adresse durch denselben User ersetzt die eigene Einladung', async () => {
  const a = await srv.api('POST', '/me/invite', { email: 'wieder@example.ch' });
  const b = await srv.api('POST', '/me/invite', { email: 'wieder@example.ch' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.notEqual(a.json.invite.invite_token, b.json.invite.invite_token);
  assert.equal(appUsers.inviteStatus(appUsers.findInviteByToken(a.json.invite.invite_token)), 'revoked');
});

test('Offene Admin-Einladung bleibt stehen (409, kein Token)', async () => {
  const adminInv = appUsers.createInvite({ email: 'kuenftig-admin@example.ch', globalRole: 'admin', invitedBy: 'root@test.dev' });
  const r = await srv.api('POST', '/me/invite', { email: 'kuenftig-admin@example.ch' });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'INVITE_PENDING');
  assert.equal(r.json.invite, undefined);
  assert.equal(appUsers.inviteStatus(appUsers.findInviteByToken(adminInv.invite_token)), 'active');
  assert.equal(mailCalls.length, 0);
});

test('Offene Einladung eines anderen Users bleibt stehen (409)', async () => {
  const mine = await srv.api('POST', '/me/invite', { email: 'geteilt@example.ch' });
  const r = await srv.api('POST', '/me/invite', { email: 'geteilt@example.ch' }, { as: OTHER });
  assert.equal(r.status, 409);
  assert.equal(r.json.error_code, 'INVITE_PENDING');
  assert.equal(appUsers.inviteStatus(appUsers.findInviteByToken(mine.json.invite.invite_token)), 'active');
});

test('Abgelaufene fremde Einladung blockiert nicht: neue Einladung ersetzt sie', async () => {
  const old = appUsers.createInvite({ email: 'verfallen@example.ch', globalRole: 'admin', invitedBy: 'root@test.dev' });
  require('../../db/schema').db.prepare("UPDATE user_invites SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(old.id);
  const r = await srv.api('POST', '/me/invite', { email: 'verfallen@example.ch' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.invite.global_role, 'user');
  assert.equal(appUsers.inviteStatus(appUsers.findInviteByToken(old.invite_token)), 'revoked');
});

test('Bestehendes Konto, ungültige Adresse, fehlendes Recht', async () => {
  const exists = await srv.api('POST', '/me/invite', { email: OTHER.toUpperCase() });
  assert.equal(exists.status, 409);
  assert.equal(exists.json.error_code, 'INVITE_USER_EXISTS');

  for (const bad of ['keine-adresse', 'a@b', 'mit leer@example.ch', 'x'.repeat(320) + '@example.ch']) {
    const r = await srv.api('POST', '/me/invite', { email: bad });
    assert.equal(r.status, 400, bad);
    assert.equal(r.json.error_code, 'EMAIL_INVALID', bad);
  }
  assert.equal((await srv.api('POST', '/me/invite', {})).json.error_code, 'EMAIL_REQUIRED');

  const forbidden = await srv.api('POST', '/me/invite', { email: 'x@example.ch' }, { as: NO_INVITE });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.json.error_code, 'INVITE_FORBIDDEN');
  assert.equal(mailCalls.length, 0);
});

test('Audit-Event: nur book/page als Ganzzahl in der Logzeile', async () => {
  const lines = [];
  const orig = logger.info;
  logger.info = (msg, ...rest) => { lines.push(String(msg)); return orig.call(logger, msg, ...rest); };
  try {
    const r = await srv.api('POST', '/me/event', {
      event: 'chatOpened',
      meta: { book: '12', page: 34, evil: 'x\n[app|admin|-|-] gefälscht', nested: { a: 1 } },
    });
    assert.equal(r.status, 200);
    const inj = await srv.api('POST', '/me/event', { event: 'lektoratOpened', meta: { book: '1\nX', page: -3 } });
    assert.equal(inj.status, 200);
  } finally {
    logger.info = orig;
  }
  assert.ok(lines.includes('Seiten-Chat geöffnet book=12 page=34'), lines.join(' | '));
  assert.ok(lines.includes('Lektorat geöffnet'), lines.join(' | '));
  assert.equal(lines.some(l => l.includes('\n') || l.includes('evil') || l.includes('object')), false);
});

test('Region ohne Sprache wird abgelehnt, Paar mit Sprache geht', async () => {
  const bad = await srv.api('PATCH', '/me/settings', { default_language: null, default_region: 'CH' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error_code, 'REGION_WITHOUT_LANGUAGE');
  const ok = await srv.api('PATCH', '/me/settings', { default_language: 'de', default_region: 'CH' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.default_region, 'CH');
  // Ein PATCH ohne Sprache/Region scheitert nicht an der Prüfung.
  assert.equal((await srv.api('PATCH', '/me/settings', { theme: 'dark' })).status, 200);
});

test('Geräte-Tokens: Deckel auf aktive Tokens, Widerrufene zählen nicht', async () => {
  const { MAX_ACTIVE_TOKENS } = require('../../routes/usersettings/device-tokens');
  const deviceTokens = require('../../db/device-tokens');
  for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) {
    deviceTokens.createDeviceToken({ userEmail: OTHER, deviceName: 'Gerät ' + i });
  }
  const over = await srv.api('POST', '/me/device-tokens', { device_name: 'zu viel' }, { as: OTHER });
  assert.equal(over.status, 409);
  assert.equal(over.json.error_code, 'DEVICE_TOKEN_LIMIT');

  const first = deviceTokens.listDeviceTokens(OTHER)[0];
  deviceTokens.revokeDeviceToken(first.id, OTHER);
  const again = await srv.api('POST', '/me/device-tokens', { device_name: 'wieder Platz' }, { as: OTHER });
  assert.equal(again.status, 200, JSON.stringify(again.json));
  assert.match(again.json.token.plain_token, /^swd_/);
});
