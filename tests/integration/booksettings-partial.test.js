'use strict';
// Integration: Bucheinstellungen als Teil-PUT (routes/booksettings.js), die
// book_settings-Zeile mit Owner-Defaults (db/book-settings.js#ensureBookSettingsRow),
// Textsorte ohne Zeile, Schulsystem-Teil-PUT, Kalenderdatum der Deadline, der
// Publikations-Teil-PUT (routes/publication.js) und die Buchtyp-SSoT der
// User-Defaults (routes/usersettings.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const dbSeed = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const OWNER = 'bs-owner@test.dev';
const EDITOR = 'bs-editor@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';

let db; let srv;

function seedBook(id, owner = OWNER) {
  dbSeed.seedBook({ id, name: `Buch ${id}`, user: owner, role: 'owner', owner, now: NOW });
  require('../../db/book-access').grantAccess(id, EDITOR, 'editor', owner);
  return id;
}

const rowOf = (id) => db.prepare('SELECT * FROM book_settings WHERE book_id = ?').get(id);

test.before(async () => {
  bootstrap();
  db = require('../../db/schema').db;
  for (const u of [OWNER, EDITOR]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  // Owner: englisch/GB, Sachbuch. Editor: deutsch/DE, Roman — sein Default darf
  // ein fremdes Buch nie bestimmen.
  db.prepare("UPDATE app_users SET default_language = 'en', default_region = 'GB', default_buchtyp = 'sachbuch' WHERE email = ?").run(OWNER);
  db.prepare("UPDATE app_users SET default_language = 'de', default_region = 'DE', default_buchtyp = 'roman' WHERE email = ?").run(EDITOR);

  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/booksettings', require('../../routes/booksettings'));
    app.use('/publication', require('../../routes/publication'));
    app.use('/me', require('../../routes/usersettings'));
  } });
});

test.after(() => srv.close());

test('Teil-PUT: fehlender Key behaelt den Wert, null loescht, Sprache/Region nicht leer', async () => {
  const id = seedBook(9601);
  let r = await srv.api('PUT', `/booksettings/${id}`, {
    language: 'de', region: 'CH', buchtyp: 'roman', stilprofil: 'knapp, trocken',
    daily_goal_chars: 2000, goal_target_chars: 300000, erzaehlperspektive: 'ich',
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.locale, 'de-CH');

  // Nur der Buchtyp: alles andere bleibt (insbesondere das Stilprofil).
  r = await srv.api('PUT', `/booksettings/${id}`, { buchtyp: 'krimi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.buchtyp, 'krimi');
  assert.equal(r.json.stilprofil, 'knapp, trocken');
  assert.equal(r.json.daily_goal_chars, 2000);
  assert.equal(r.json.erzaehlperspektive, 'ich');
  assert.equal(r.json.language, 'de');

  // null = nicht gesetzt (Default), 0 = bewusst kein Tagesziel.
  r = await srv.api('PUT', `/booksettings/${id}`, { daily_goal_chars: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.daily_goal_chars, 0);
  assert.equal((await srv.api('GET', `/booksettings/${id}`)).json.daily_goal_chars, 0);
  r = await srv.api('PUT', `/booksettings/${id}`, { daily_goal_chars: null, erzaehlperspektive: null });
  assert.equal(r.status, 200);
  assert.equal(r.json.daily_goal_chars, null);
  assert.equal(r.json.erzaehlperspektive, null);
  assert.equal(r.json.goal_target_chars, 300000);
  assert.equal((await srv.api('PUT', `/booksettings/${id}`, { daily_goal_chars: 50 })).status, 400);

  r = await srv.api('PUT', `/booksettings/${id}`, { language: '' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'LANGUAGE_REGION_REQUIRED');
  assert.equal((await srv.api('PUT', `/booksettings/${id}`, { erzaehlzeit: 'futur' })).json.error_code, 'INVALID_TEMPUS');

  // Buchtyp-SSoT: jeder Typ aus prompt-config.json geht durch.
  assert.equal((await srv.api('PUT', `/booksettings/${id}`, { buchtyp: 'sachbuch' })).status, 200);
  assert.equal((await srv.api('PUT', `/booksettings/${id}`, { buchtyp: 'mondbuch' })).json.error_code, 'INVALID_BUCHTYP');
});

test('allow_lektor_book_chat: nur der Owner setzt es, ein Editor wird still ignoriert', async () => {
  const id = seedBook(9602);
  let r = await srv.api('PUT', `/booksettings/${id}`, { allow_lektor_book_chat: 1, buch_kontext: 'Kontext' }, { as: EDITOR });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.allow_lektor_book_chat, 0);
  assert.equal(r.json.buch_kontext, 'Kontext', 'der Rest des Bodys wird trotzdem gespeichert');
  r = await srv.api('PUT', `/booksettings/${id}`, { allow_lektor_book_chat: 1 });
  assert.equal(r.json.allow_lektor_book_chat, 1);
  r = await srv.api('PUT', `/booksettings/${id}`, { allow_lektor_book_chat: 0 }, { as: EDITOR });
  assert.equal(r.json.allow_lektor_book_chat, 1);
});

test('is_finished 0→1 haelt eine Auto-Fassung fest', async () => {
  const id = seedBook(9603);
  // Eine Fassung braucht Inhalt (leeres Buch → BOOK_EMPTY, keine Fassung).
  db.prepare(`INSERT INTO pages (page_id, book_id, page_name, body_html, position, updated_at)
              VALUES (?, ?, 'Abschnitt 1', '<p>Text</p>', 1, ?)`).run(id * 10 + 1, id, NOW);
  const before = db.prepare('SELECT COUNT(*) AS n FROM book_snapshots WHERE book_id = ?').get(id).n;
  const r = await srv.api('PUT', `/booksettings/${id}`, { is_finished: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.json.is_finished, 1);
  let n = before;
  for (let i = 0; i < 50 && n === before; i++) {
    await new Promise((res) => setTimeout(res, 20));
    n = db.prepare('SELECT COUNT(*) AS n FROM book_snapshots WHERE book_id = ?').get(id).n;
  }
  assert.equal(n, before + 1);
});

test('Zeile ohne Formular: Teil-Setter legen sie mit den Owner-Defaults an', async () => {
  const id = seedBook(9604);
  assert.equal(rowOf(id), undefined);
  // Ohne Zeile liest auch der Editor die Defaults des OWNERS.
  let g = await srv.api('GET', `/booksettings/${id}`, null, { as: EDITOR });
  assert.equal(g.json.language, 'en');
  assert.equal(g.json.region, 'GB');
  assert.equal(g.json.buchtyp, 'sachbuch');

  const r = await srv.api('PUT', `/booksettings/${id}/entities-enabled`, { enabled: true }, { as: EDITOR });
  assert.equal(r.status, 200);
  const row = rowOf(id);
  assert.equal(row.language, 'en');
  assert.equal(row.region, 'GB');
  assert.equal(row.buchtyp, 'sachbuch');
  assert.equal(row.entities_enabled, 1);

  // Teil-PUT auf das Formular ohne Sprache/Region: Zeile bleibt englisch.
  const p = await srv.api('PUT', `/booksettings/${id}`, { buch_kontext: 'x' });
  assert.equal(p.status, 200);
  assert.equal(p.json.locale, 'en-GB');
});

test('Textsorte ohne book_settings-Zeile wird gespeichert', async () => {
  const id = seedBook(9605);
  db.prepare("UPDATE app_users SET default_buchtyp = 'journalismus' WHERE email = ?").run(OWNER);
  try {
    const r = await srv.api('PUT', `/booksettings/${id}/textsorte`, { textsorte: 'kommentar' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(rowOf(id).textsorte, 'kommentar');
    assert.equal(rowOf(id).buchtyp, 'journalismus');
    assert.equal((await srv.api('GET', `/booksettings/${id}`)).json.textsorte, 'kommentar');
  } finally {
    db.prepare("UPDATE app_users SET default_buchtyp = 'sachbuch' WHERE email = ?").run(OWNER);
  }
});

test('Schulsystem: fehlender Key laesst es stehen, null entfernt es', async () => {
  const id = seedBook(9606);
  let r = await srv.api('PUT', `/booksettings/${id}/schulsystem`, { schulsystem: { vorlage: 'ch_so_1990' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await srv.api('PUT', `/booksettings/${id}/schulsystem`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.schulsystem?.vorlage, 'ch_so_1990');
  r = await srv.api('PUT', `/booksettings/${id}/schulsystem`, { schulsystem: null });
  assert.equal(r.json.schulsystem, null);
});

test('goal_deadline: nur echte Kalendertage', async () => {
  const id = seedBook(9607);
  for (const bad of ['2025-02-30', '2025-13-01', '2025-04-31', '25-01-01']) {
    const r = await srv.api('PUT', `/booksettings/${id}`, { goal_deadline: bad });
    assert.equal(r.status, 400, bad);
  }
  const ok = await srv.api('PUT', `/booksettings/${id}`, { goal_deadline: '2024-02-29' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.goal_deadline, '2024-02-29');
  const clear = await srv.api('PUT', `/booksettings/${id}`, { goal_deadline: '' });
  assert.equal(clear.json.goal_deadline, null);
});

test('Publikation: Teil-PUT behaelt nicht uebergebene Felder', async () => {
  const id = seedBook(9608);
  let r = await srv.api('PUT', `/publication/${id}`, { subtitle: 'Erster Untertitel', author_name: 'Anna Autorin', epub_justify: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await srv.api('PUT', `/publication/${id}`, { subtitle: 'Zweiter Untertitel' });
  assert.equal(r.status, 200);
  assert.equal(r.json.subtitle, 'Zweiter Untertitel');
  assert.equal(r.json.author_name, 'Anna Autorin');
  assert.equal(r.json.epub_justify, false);
});

test('User-Defaults: jeder Buchtyp der SSoT ist als Default erlaubt', async () => {
  const r = await srv.api('PATCH', '/me/settings', { default_buchtyp: 'journalismus' }, { as: EDITOR });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.default_buchtyp, 'journalismus');
  assert.equal((await srv.api('PATCH', '/me/settings', { default_buchtyp: 'mondbuch' }, { as: EDITOR })).status, 400);
});

test('Buchanlage: Zeile mit Anleger-Defaults, Folge-PUT der Anlage-Maske laesst das Stilprofil-Seed stehen', async () => {
  const contentStore = require('../../lib/content-store');
  const { saveAuthorProfileText } = require('../../db/author-profile');
  saveAuthorProfileText(OWNER, 'Kurze Saetze, viel Weissraum.');
  const created = await contentStore.createBook({ name: 'Neu', owner_email: OWNER }, { session: { user: { email: OWNER } } });
  const row = rowOf(created.id);
  assert.ok(row, 'Zeile entsteht bei der Anlage');
  assert.equal(row.language, 'en');
  assert.equal(row.region, 'GB');
  assert.equal(row.stilprofil, 'Kurze Saetze, viel Weissraum.');

  require('../../db/book-access').grantAccess(created.id, OWNER, 'owner', OWNER);
  // Genau der Body, den public/js/book/book-create.js schickt.
  const r = await srv.api('PUT', `/booksettings/${created.id}`, { language: 'de', region: 'CH', buchtyp: 'roman' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.stilprofil, 'Kurze Saetze, viel Weissraum.');
  assert.equal(r.json.buchtyp, 'roman');
  assert.equal(r.json.locale, 'de-CH');
});

test('Owner ohne Profil-Sprache: neues Buch in seiner UI-Sprache, Region passend', async () => {
  const UI_EN = 'bs-ui-en@test.dev';
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(UI_EN);
  // Profil-Region der anderen Sprache (CH zu en) darf nicht durchschlagen.
  db.prepare("UPDATE app_users SET language = 'en', default_language = NULL, default_region = 'CH' WHERE email = ?").run(UI_EN);
  const id = seedBook(9611, UI_EN);
  const g = await srv.api('GET', `/booksettings/${id}`, null, { as: UI_EN });
  assert.equal(g.status, 200, JSON.stringify(g.json));
  assert.equal(g.json.language, 'en');
  assert.equal(g.json.region, 'US');
});

test('PATCH /me/settings: Sprache/Region muessen zusammenpassen (wirksames Paar)', async () => {
  const U = 'bs-pair@test.dev';
  db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(U);
  db.prepare("UPDATE app_users SET default_language = 'de', default_region = 'CH' WHERE email = ?").run(U);
  let r = await srv.api('PATCH', '/me/settings', { default_language: 'en', default_region: 'CH' }, { as: U });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'LANGUAGE_REGION_MISMATCH');
  // Nur die Sprache: gespeicherte Region CH passt nicht zu en.
  r = await srv.api('PATCH', '/me/settings', { default_language: 'en' }, { as: U });
  assert.equal(r.json.error_code, 'LANGUAGE_REGION_MISMATCH');
  r = await srv.api('PATCH', '/me/settings', { default_language: 'en', default_region: 'GB' }, { as: U });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.default_region, 'GB');
  // Altbestand mit unpassendem Paar: ein Theme-PATCH scheitert nicht daran.
  db.prepare("UPDATE app_users SET default_language = 'de', default_region = 'US' WHERE email = ?").run(U);
  r = await srv.api('PATCH', '/me/settings', { theme: 'dark' }, { as: U });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('PUT /booksettings: Sprache/Region muessen zusammenpassen (wirksames Paar)', async () => {
  const id = seedBook(9612);
  let r = await srv.api('PUT', `/booksettings/${id}`, { language: 'de', region: 'CH' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // Nur die Sprache: gespeicherte Region CH passt nicht zu en — ergaebe die
  // Locale en-CH, fuer die es keine Prompts gibt (Fallback auf de-CH).
  r = await srv.api('PUT', `/booksettings/${id}`, { language: 'en' });
  assert.equal(r.status, 400);
  assert.equal(r.json.error_code, 'LANGUAGE_REGION_MISMATCH');
  r = await srv.api('PUT', `/booksettings/${id}`, { language: 'de', region: 'US' });
  assert.equal(r.json.error_code, 'LANGUAGE_REGION_MISMATCH');
  assert.equal(rowOf(id).language, 'de');
  r = await srv.api('PUT', `/booksettings/${id}`, { language: 'en', region: 'GB' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.locale, 'en-GB');
  // Altbestand mit unpassendem Paar: ein PUT ohne Sprache/Region scheitert nicht daran.
  db.prepare("UPDATE book_settings SET language = 'de', region = 'US' WHERE book_id = ?").run(id);
  r = await srv.api('PUT', `/booksettings/${id}`, { buchtyp: 'krimi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('.swbook: Handlungsjahr und Sprachkonventionen reisen mit Export und Import', async () => {
  const id = seedBook(9613);
  const r = await srv.api('PUT', `/booksettings/${id}`, {
    handlungsjahr: 1987, gender_schreibweise: 'doppelpunkt', ansprache: 'sie', mundart_dialoge: 1,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const { buildBookJson } = require('../../lib/book-bundle');
  const { applyBundleSettings } = require('../../lib/bundle-apply');
  const { bookSettingsForBundle } = require('../../routes/book-migration');
  const json = buildBookJson({ book: { name: 'X' }, settings: bookSettingsForBundle(id), nodes: [] });
  assert.equal(json.book.settings.handlungsjahr, 1987);
  const ziel = seedBook(9614);
  applyBundleSettings(ziel, json.book.settings);
  const got = require('../../db/book-settings').getBookSettings(ziel);
  assert.equal(got.handlungsjahr, 1987);
  assert.equal(got.gender_schreibweise, 'doppelpunkt');
  assert.equal(got.ansprache, 'sie');
  assert.equal(got.mundart_dialoge, 1);
  // Fremdwerte aus einer Datei landen nie in der Spalte.
  applyBundleSettings(ziel, { handlungsjahr: 99999, gender_schreibweise: 'x', ansprache: 'ihr' });
  const clean = require('../../db/book-settings').getBookSettings(ziel);
  assert.equal(clean.handlungsjahr, null);
  assert.equal(clean.gender_schreibweise, null);
  assert.equal(clean.ansprache, null);
});

test('PUT /booksettings: Handlungsjahr und Sprachkonventionen validiert, Teil-PUT, null loescht', async () => {
  const id = seedBook(9615);
  let r = await srv.api('PUT', `/booksettings/${id}`, { gender_schreibweise: 'unterstrich' });
  assert.equal(r.status, 400);
  assert.equal(r.json.params.field, 'gender_schreibweise');
  r = await srv.api('PUT', `/booksettings/${id}`, { ansprache: 'ihr' });
  assert.equal(r.json.params.field, 'ansprache');
  r = await srv.api('PUT', `/booksettings/${id}`, { handlungsjahr: 3000 });
  assert.equal(r.json.params.field, 'handlungsjahr');
  r = await srv.api('PUT', `/booksettings/${id}`, { gender_schreibweise: 'stern', ansprache: 'du', mundart_dialoge: true, handlungsjahr: '1912' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.gender_schreibweise, r.json.ansprache, r.json.mundart_dialoge, r.json.handlungsjahr], ['stern', 'du', 1, 1912]);
  r = await srv.api('PUT', `/booksettings/${id}`, { buchtyp: 'roman' });
  assert.equal(r.json.gender_schreibweise, 'stern');
  r = await srv.api('PUT', `/booksettings/${id}`, { gender_schreibweise: null, ansprache: '', handlungsjahr: null, mundart_dialoge: 0 });
  assert.deepEqual([r.json.gender_schreibweise, r.json.ansprache, r.json.mundart_dialoge, r.json.handlungsjahr], [null, null, 0, null]);
});
