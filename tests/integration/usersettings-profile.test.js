'use strict';
// Integration: «Profil & Einstellungen» — Anzeigename (nur lokale Konten,
// routes/usersettings.js), Löschen eigener Wörterbuch-/Regel-Einträge auch zu
// einem Buch, aus dem der User entfernt wurde (routes/dictionary.js,
// routes/languagetool.js#/rules), die entfernte Spalte model_override und der
// gespeicherte Zustand der Werkzeug-Kachel (overview_tools_collapsed) und der
// Schalter der Namens-Autovervollständigung (name_autocomplete) und die
// Einstellung der Live-Stilmarkierungen (style_marks) und die Kontaktdaten
// für Einreichungen (contact).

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
      app.use('/', require('../../routes/proxies').router);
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

test('Namens-Autovervollständigung: Default aus, nur boolesch', async () => {
  assert.equal((await srv.api('GET', '/me/settings')).json.name_autocomplete, false, 'Default aus');

  const on = await srv.api('PATCH', '/me/settings', { name_autocomplete: true });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.name_autocomplete, true);
  assert.equal(db.prepare('SELECT name_autocomplete AS v FROM app_users WHERE email = ?').get(LOCAL).v, 1);

  // Ein PATCH ohne das Feld lässt es stehen.
  await srv.api('PATCH', '/me/settings', { theme: 'light' });
  assert.equal((await srv.api('GET', '/me/settings')).json.name_autocomplete, true);

  const bad = await srv.api('PATCH', '/me/settings', { name_autocomplete: 1 });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.params.field, 'name_autocomplete');

  await srv.api('PATCH', '/me/settings', { name_autocomplete: false });
  assert.equal((await srv.api('GET', '/me/settings')).json.name_autocomplete, false);
});

test('Fensteraufteilung: feldweise zusammengeführt, Ungültiges fällt weg, null setzt zurück', async () => {
  const layout = async () => (await srv.api('GET', '/me/settings')).json.layout;
  const patch = (v) => srv.api('PATCH', '/me/settings', { layout: v });
  assert.deepEqual(await layout(), {}, 'Default');

  assert.equal((await patch({ sidebarWidth: 340, sidebarHidden: true })).status, 200);
  // Zweites Gerät ändert nur die Höhe: die Breite bleibt.
  await patch({ asideStackTop: 62.5, fremd: 1, asideWidth: 'breit' });
  assert.deepEqual(await layout(), { sidebarWidth: 340, asideStackTop: 62.5, sidebarHidden: true });
  const cfg = await srv.api('GET', '/config');
  assert.deepEqual(cfg.json.userSettings.layout, await layout());
  assert.deepEqual((await srv.api('GET', '/me/settings', undefined, { as: OIDC })).json.layout, {}, 'anderes Konto');

  await patch({ sidebarWidth: null, sidebarHidden: null });
  assert.deepEqual(await layout(), { asideStackTop: 62.5 });
  assert.equal((await patch([1])).json.params.field, 'layout');
  await patch(null);
  assert.equal(db.prepare('SELECT layout_json AS v FROM app_users WHERE email = ?').get(LOCAL).v, null);
});

test('Stilmarkierungen: Default aus, normalisiert, fremde Keys bleiben, null setzt zurück', async () => {
  const d = (await srv.api('GET', '/me/settings')).json.style_marks;
  assert.equal(d.enabled, false, 'Default aus');
  assert.equal(d.sentenceMax, 30);

  const on = await srv.api('PATCH', '/me/settings', { style_marks: { enabled: true, sentenceMax: 999, cats: { repeat: false }, readability: true } });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.style_marks.enabled, true);
  assert.equal(on.json.style_marks.sentenceMax, 50, 'auf die Obergrenze geklemmt');
  assert.equal(on.json.style_marks.cats.repeat, false);
  assert.equal(on.json.style_marks.readability, true, 'fremder Key bleibt');

  const cfg = await srv.api('GET', '/config');
  assert.equal(cfg.json.userSettings.style_marks.enabled, true, '/config liefert die Einstellung');

  for (const bad of [true, 'an', [1]]) {
    const r = await srv.api('PATCH', '/me/settings', { style_marks: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.json.params.field, 'style_marks');
  }

  await srv.api('PATCH', '/me/settings', { style_marks: null });
  assert.equal((await srv.api('GET', '/me/settings')).json.style_marks.enabled, false);
  assert.equal(db.prepare('SELECT style_marks AS v FROM app_users WHERE email = ?').get(LOCAL).v, null);
});

test('Kontaktdaten: leer per Default, normalisiert, gedeckelt, null setzt zurück', async () => {
  const d = (await srv.api('GET', '/me/settings')).json.contact;
  assert.deepEqual(d, { name: '', address: '', email: '', phone: '', website: '' });

  const on = await srv.api('PATCH', '/me/settings', {
    contact: { name: '  Cora   Muster ', address: 'Gasse 1\r\n\n  8000 Zürich  ', email: 'c@example.org', phone: 'x'.repeat(100), fremd: 'weg' },
  });
  assert.equal(on.status, 200, JSON.stringify(on.json));
  assert.equal(on.json.contact.name, 'Cora Muster');
  assert.equal(on.json.contact.address, 'Gasse 1\n8000 Zürich', 'Leerzeilen und Ränder fallen weg');
  assert.equal(on.json.contact.phone.length, 60, 'auf den Deckel gekürzt');
  assert.equal('fremd' in on.json.contact, false);
  assert.equal(require('../../db/app-users').contactOf(LOCAL).email, 'c@example.org');

  for (const bad of ['Cora', [1], true]) {
    const r = await srv.api('PATCH', '/me/settings', { contact: bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.json.params.field, 'contact');
  }

  // Lauter leere Felder = nicht gesetzt (NULL), genau wie null.
  await srv.api('PATCH', '/me/settings', { contact: { name: ' ' } });
  assert.equal(db.prepare('SELECT contact_json AS v FROM app_users WHERE email = ?').get(LOCAL).v, null);
  await srv.api('PATCH', '/me/settings', { contact: { email: 'c@example.org' } });
  await srv.api('PATCH', '/me/settings', { contact: null });
  assert.equal(db.prepare('SELECT contact_json AS v FROM app_users WHERE email = ?').get(LOCAL).v, null);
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
