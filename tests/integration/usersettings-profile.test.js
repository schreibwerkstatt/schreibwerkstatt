'use strict';
// Integration: «Profil & Einstellungen» — Anzeigename (nur lokale Konten,
// routes/usersettings.js), Löschen eigener Wörterbuch-/Regel-Einträge auch zu
// einem Buch, aus dem der User entfernt wurde (routes/dictionary.js,
// routes/languagetool.js#/rules), die entfernte Spalte model_override und der
// gespeicherte Zustand der Werkzeug-Kachel (overview_tools_collapsed).

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp, AS_HEADER } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const LOCAL = 'pf-local@test.dev';
const OIDC = 'pf-oidc@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

let db; let srv;
// Sitzung je User bleibt über Requests bestehen — der Test prüft, dass PATCH
// den Anzeigenamen in der laufenden Sitzung nachzieht.
const sessions = {};

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  for (const u of [LOCAL, OIDC]) {
    db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(u, 'Alt');
  }
  require('../../db/user-credentials').setPassword(LOCAL, 'scrypt$dummy');

  srv = await startApp({
    user: LOCAL,
    session: (req, s) => {
      const email = req.headers[AS_HEADER] || s.user;
      sessions[email] = sessions[email] || { user: { email, name: 'Alt' } };
      return sessions[email];
    },
    mount: (app) => {
      app.use('/me', require('../../routes/usersettings'));
      app.use('/dictionary', require('../../routes/dictionary'));
      app.use('/languagetool', require('../../routes/languagetool'));
    },
  });
});

test.after(() => srv.close());

test('Anzeigename: lokales Konto änderbar, Sitzung zieht nach', async () => {
  let g = await srv.api('GET', '/me/settings');
  assert.equal(g.json.display_name_editable, true);
  assert.equal('model_override' in g.json, false);

  const r = await srv.api('PATCH', '/me/settings', { display_name: '  Neu Name  ' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.display_name, 'Neu Name');
  assert.equal(sessions[LOCAL].user.name, 'Neu Name');

  for (const bad of ['   ', 'x'.repeat(81), 42]) {
    const b = await srv.api('PATCH', '/me/settings', { display_name: bad });
    assert.equal(b.status, 400);
    assert.equal(b.json.error_code, 'INVALID_DISPLAY_NAME');
  }
});

test('Werkzeug-Kachel: eingeklappt wird im Profil gespeichert, nur boolesch', async () => {
  assert.equal((await srv.api('GET', '/me/settings')).json.overview_tools_collapsed, false, 'Default offen');

  const on = await srv.api('PATCH', '/me/settings', { overview_tools_collapsed: true });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.overview_tools_collapsed, true);
  assert.equal((await srv.api('GET', '/me/settings')).json.overview_tools_collapsed, true);
  assert.equal(db.prepare('SELECT overview_tools_collapsed AS v FROM app_users WHERE email = ?').get(LOCAL).v, 1);

  // Ein PATCH ohne das Feld lässt es stehen.
  await srv.api('PATCH', '/me/settings', { theme: 'dark' });
  assert.equal((await srv.api('GET', '/me/settings')).json.overview_tools_collapsed, true);

  const bad = await srv.api('PATCH', '/me/settings', { overview_tools_collapsed: 'ja' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.params.field, 'overview_tools_collapsed');

  await srv.api('PATCH', '/me/settings', { overview_tools_collapsed: false });
  assert.equal((await srv.api('GET', '/me/settings')).json.overview_tools_collapsed, false);
});

test('Anzeigename: OIDC-Konto (ohne Passwort) nicht änderbar', async () => {
  const g = await srv.api('GET', '/me/settings', null, { as: OIDC });
  assert.equal(g.json.display_name_editable, false);
  const r = await srv.api('PATCH', '/me/settings', { display_name: 'Anders' }, { as: OIDC });
  assert.equal(r.status, 403);
  assert.equal(r.json.error_code, 'DISPLAY_NAME_NOT_EDITABLE');
  assert.equal(require('../../db/app-users').getUser(OIDC).display_name, 'Alt');
});

test('Eigene Wörterbuch-/Regel-Einträge eines Buchs ohne Zugriff lassen sich löschen', async () => {
  // Buch eines anderen Owners, LOCAL hat KEINEN Zugriff (mehr).
  seedBook({ id: 9721, name: 'Fremd', user: null, owner: OIDC, now: NOW });
  const dict = require('../../db/user-dictionary');
  const ltRules = require('../../db/languagetool-rules');
  dict.add(LOCAL, { word: 'Zwergling', bookId: 9721, lang: '*' });
  ltRules.add(LOCAL, { ruleId: 'SOME_RULE', bookId: 9721 });

  const d = await srv.api('DELETE', '/dictionary', { word: 'Zwergling', bookId: 9721, lang: '*' });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(d.json.removed, 1);
  const l = await srv.api('DELETE', '/languagetool/rules', { ruleId: 'SOME_RULE', bookId: 9721 });
  assert.equal(l.status, 200, JSON.stringify(l.json));
  assert.equal(l.json.removed, 1);

  // Fremde Zeilen bleiben unberührt: gelöscht wird nur, was dem User gehört.
  dict.add(OIDC, { word: 'Zwergling', bookId: 9721, lang: '*' });
  const d2 = await srv.api('DELETE', '/dictionary', { word: 'Zwergling', bookId: 9721, lang: '*' });
  assert.equal(d2.json.removed, 0);
  assert.equal(dict.listForUser(OIDC).length, 1);
});
