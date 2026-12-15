'use strict';
// Admin-Benachrichtigungen folgen der Forward-Adresse `mail.notify.admin_recipient`:
// gesetzt → nur diese Adresse, leer → alle aktiven Admin-User. Gilt für jede
// Admin-Mail, auch die Zugangsanfrage aus dem öffentlichen Formular.

const test = require('node:test');
const assert = require('node:assert/strict');

const { useTmpDb } = require('./_helpers/tmp-db');
useTmpDb('notify-admin-recipient');

delete process.env.ADMIN_EMAIL;
require('../../db/migrations').runMigrations();
const appUsers = require('../../db/app-users');
const appSettings = require('../../lib/app-settings');
const mailer = require('../../lib/mailer');
const notify = require('../../lib/notify');

appUsers.createUser({ email: 'admin-a@x.test', globalRole: 'admin', language: 'en' });
appUsers.createUser({ email: 'admin-b@x.test', globalRole: 'admin' });
appUsers.createUser({ email: 'user@x.test' });

const REQ = { email: 'neu@x.test', displayName: 'Neu', ip: '1.2.3.4', createdAt: '2026-12-15T10:00:00Z', message: '', source: '', sourceNote: '' };

async function captureSends(fn) {
  const sent = [];
  const orig = mailer.send;
  mailer.send = async (opts) => { sent.push(opts); };
  try { await fn(); } finally { mailer.send = orig; }
  return sent;
}

test('Zugangsanfrage ohne Forward-Adresse → alle aktiven Admins, je in ihrer Sprache', async () => {
  appSettings.set('mail.notify.admin_recipient', '');
  const sent = await captureSends(() => notify.notifyRegistrationRequest(REQ));
  assert.deepEqual(sent.map(s => s.to).sort(), ['admin-a@x.test', 'admin-b@x.test']);
  assert.ok(sent.every(s => s.template === 'registration-request-admin'));
  assert.equal(sent.find(s => s.to === 'admin-a@x.test').locale, 'en');
  assert.equal(sent[0].ctx.email, 'neu@x.test');
});

test('Zugangsanfrage mit Forward-Adresse → nur diese Adresse', async () => {
  appSettings.set('mail.notify.admin_recipient', 'forward@elsewhere.test');
  try {
    const sent = await captureSends(() => notify.notifyRegistrationRequest(REQ));
    assert.deepEqual(sent.map(s => s.to), ['forward@elsewhere.test']);
  } finally {
    appSettings.set('mail.notify.admin_recipient', '');
  }
});

test('localeFor: Kontosprache vor Ersatzsprache, Unbekanntes faellt auf de', () => {
  assert.equal(mailer.localeFor('admin-a@x.test', 'de'), 'en', 'Konto (en) schlaegt Ersatz');
  assert.equal(mailer.localeFor('admin-b@x.test', 'en'), 'de', 'Konto (de) schlaegt Ersatz');
  assert.equal(mailer.localeFor('fremd@x.test', 'en'), 'en', 'ohne Konto: Ersatz');
  assert.equal(mailer.localeFor('fremd@x.test'), 'de');
  assert.equal(mailer.localeFor('fremd@x.test', 'fr'), 'de', 'unbekannte Sprache → de');
  assert.equal(mailer.localeFor(null, 'en'), 'en');
});

test('Einladung traegt ihre Sprache (findInviteByToken + listActiveInvites)', () => {
  const inv = appUsers.createInvite({ email: 'eingeladen@x.test', invitedBy: 'admin-a@x.test', language: 'en' });
  assert.equal(inv.language, 'en');
  assert.equal(appUsers.listActiveInvites().find(i => i.id === inv.id).language, 'en');
  const def = appUsers.createInvite({ email: 'eingeladen2@x.test', invitedBy: 'admin-a@x.test' });
  assert.equal(def.language, 'de');
});
