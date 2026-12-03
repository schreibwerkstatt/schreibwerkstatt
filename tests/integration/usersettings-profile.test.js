'use strict';
// Integration: «Profil & Einstellungen» — Anzeigename (nur lokale Konten,
// routes/usersettings.js), Löschen eigener Wörterbuch-/Regel-Einträge auch zu
// einem Buch, aus dem der User entfernt wurde (routes/dictionary.js,
// routes/languagetool.js#/rules), und die entfernte Spalte model_override.

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

const LOCAL = 'pf-local@test.dev';
const OIDC = 'pf-oidc@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

let db; let server; let baseUrl;
const sessions = {};

async function call(method, path, body, user = LOCAL) {
  const r = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-test-user': user },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  for (const u of [LOCAL, OIDC]) {
    db.prepare('INSERT OR IGNORE INTO app_users (email, display_name) VALUES (?, ?)').run(u, 'Alt');
  }
  require('../../db/user-credentials').setPassword(LOCAL, 'scrypt$dummy');

  const app = express();
  app.use((req, _res, next) => {
    const email = req.headers['x-test-user'] || LOCAL;
    sessions[email] = sessions[email] || { user: { email, name: 'Alt' } };
    req.session = sessions[email];
    next();
  });
  app.use('/me', require('../../routes/usersettings'));
  app.use('/dictionary', require('../../routes/dictionary'));
  app.use('/languagetool', require('../../routes/languagetool'));
  await new Promise((resolve) => {
    server = app.listen(0, () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
});

test.after(() => new Promise((resolve) => server.close(resolve)));

test('Anzeigename: lokales Konto änderbar, Sitzung zieht nach', async () => {
  let g = await call('GET', '/me/settings');
  assert.equal(g.body.display_name_editable, true);
  assert.equal('model_override' in g.body, false);

  const r = await call('PATCH', '/me/settings', { display_name: '  Neu Name  ' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.display_name, 'Neu Name');
  assert.equal(sessions[LOCAL].user.name, 'Neu Name');

  for (const bad of ['   ', 'x'.repeat(81), 42]) {
    const b = await call('PATCH', '/me/settings', { display_name: bad });
    assert.equal(b.status, 400);
    assert.equal(b.body.error_code, 'INVALID_DISPLAY_NAME');
  }
});

test('Anzeigename: OIDC-Konto (ohne Passwort) nicht änderbar', async () => {
  const g = await call('GET', '/me/settings', null, OIDC);
  assert.equal(g.body.display_name_editable, false);
  const r = await call('PATCH', '/me/settings', { display_name: 'Anders' }, OIDC);
  assert.equal(r.status, 403);
  assert.equal(r.body.error_code, 'DISPLAY_NAME_NOT_EDITABLE');
  assert.equal(require('../../db/app-users').getUser(OIDC).display_name, 'Alt');
});

test('Eigene Wörterbuch-/Regel-Einträge eines Buchs ohne Zugriff lassen sich löschen', async () => {
  // Buch eines anderen Owners, LOCAL hat KEINEN Zugriff (mehr).
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at, owner_email) VALUES (?, ?, ?, ?, ?)')
    .run(9721, 'Fremd', NOW, NOW, OIDC);
  const dict = require('../../db/user-dictionary');
  const ltRules = require('../../db/languagetool-rules');
  dict.add(LOCAL, { word: 'Zwergling', bookId: 9721, lang: '*' });
  ltRules.add(LOCAL, { ruleId: 'SOME_RULE', bookId: 9721 });

  const d = await call('DELETE', '/dictionary', { word: 'Zwergling', bookId: 9721, lang: '*' });
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.removed, 1);
  const l = await call('DELETE', '/languagetool/rules', { ruleId: 'SOME_RULE', bookId: 9721 });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  assert.equal(l.body.removed, 1);

  // Fremde Zeilen bleiben unberührt: gelöscht wird nur, was dem User gehört.
  dict.add(OIDC, { word: 'Zwergling', bookId: 9721, lang: '*' });
  const d2 = await call('DELETE', '/dictionary', { word: 'Zwergling', bookId: 9721, lang: '*' });
  assert.equal(d2.body.removed, 0);
  assert.equal(dict.listForUser(OIDC).length, 1);
});
