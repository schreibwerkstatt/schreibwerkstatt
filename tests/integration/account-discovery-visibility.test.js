'use strict';
// Zwei Antworten auf dieselbe Frage: „Gibt es diese Adresse bei uns, und wer
// ist sie?" — beide Wege dürfen kein Account-Verzeichnis aufrollen.
//
//   - GET  /me/users-light   Der Sichtkreis muss am Session-User hängen, nicht an
//                            der app_users-Tabelle. Geprüft über die echte Route
//                            (nicht nur über db/user-directory.js), damit ein
//                            späterer Ausweg — eigene Query in der Route, Fallback
//                            auf "alle", ignorierte Session — rot wird.
//   - POST /books/:id/share  Ein gesperrtes oder gelöschtes Konto muss wie eine
//                            unbekannte Adresse antworten; der Status im Fehler
//                            wäre ein Orakel über beliebige E-Mails der Instanz.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

bootstrap();

const appUsers = require('../../db/app-users');
const bookAccess = require('../../db/book-access');

const ME = 'sichtbar@test.dev';
const CO = 'mitgeteilttester@test.dev';
const OUTSIDER = 'fremder@test.dev';
const GESPERRT = 'gesperrt@test.dev';
const GELOESCHT = 'geloescht@test.dev';
const MY_BOOK = 9201;

let srv;

async function usersLight() {
  const r = await srv.api('GET', '/me/users-light');
  assert.equal(r.status, 200);
  return r.json.users;
}

async function share(email) {
  const r = await srv.api('POST', `/books/${MY_BOOK}/share`, { email, role: 'viewer' });
  return { status: r.status, json: r.json };
}

const emailsOf = (rows) => rows.map(r => r.email).sort();

test.before(async () => {
  appUsers.createUser({ email: ME, displayName: 'Sichtbar' });
  appUsers.createUser({ email: CO, displayName: 'Mitgeteilt' });
  appUsers.createUser({ email: OUTSIDER, displayName: 'Fremd' });
  appUsers.createUser({ email: GESPERRT, displayName: 'Gesperrt' });
  appUsers.createUser({ email: GELOESCHT, displayName: 'Geloescht' });
  appUsers.setStatus(GESPERRT, 'suspended');
  appUsers.setStatus(GELOESCHT, 'deleted');

  seedBook({ id: MY_BOOK, name: 'Mein Buch', user: ME, role: 'owner', owner: ME });
  bookAccess.grantAccess(MY_BOOK, CO, 'viewer', ME);

  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/me', require('../../routes/usersettings'));
    app.use('/books', require('../../routes/book-access'));
  } });
});

test.after(() => srv?.close());

test('sieht sich selbst und das Co-Mitglied, nicht den Dritten', async () => {
  srv.user = ME;
  assert.deepEqual(emailsOf(await usersLight()), [CO, ME]);
});

test('der Co-Mitglieder sieht umgekehrt dich, aber nicht den Dritten', async () => {
  srv.user = CO;
  assert.deepEqual(emailsOf(await usersLight()), [CO, ME]);
});

test('ohne Buchkontakte bleibt nur der eigene Account', async () => {
  srv.user = OUTSIDER;
  assert.deepEqual(emailsOf(await usersLight()), [OUTSIDER]);
});

test('ohne Session ist die Liste leer — kein Fallback auf alle Konten', async () => {
  srv.user = null;
  assert.deepEqual(await usersLight(), []);
});

test('Share-Orakel: gesperrt und geloescht antworten wie eine unbekannte Adresse', async () => {
  srv.user = ME;
  const unbekannt = await share('nie@registriert.test.dev');

  for (const adresse of [GESPERRT, GELOESCHT]) {
    const res = await share(adresse);
    assert.deepEqual(res, unbekannt,
      `${adresse} darf sich nicht von einer unbekannten Adresse unterscheiden`);
    assert.equal(JSON.stringify(res.json).includes('suspended'), false);
    assert.equal(JSON.stringify(res.json).includes('deleted'), false);
  }
  assert.equal(unbekannt.status, 404);
  assert.equal(unbekannt.json.error_code, 'USER_NOT_FOUND');
});

test('ein aktives Konto laesst sich weiterhin teilen', async () => {
  srv.user = ME;
  const res = await share(OUTSIDER);
  assert.equal(res.status, 200);
  assert.equal(bookAccess.getBookRole(MY_BOOK, OUTSIDER), 'viewer');
});
