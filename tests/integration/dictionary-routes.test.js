'use strict';
// Integration: Wörterbuch-Pflege im Profil (routes/dictionary.js) — Bearbeiten
// (Schreibweise, Geltungsbereich, Zusammenführen, Buch-ACL am Ziel), Import
// einer Wortliste, `covered_by` für überflüssige Einträge, NFC beim Anlegen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

const ME = 'dict-me@test.dev';
const OTHER = 'dict-other@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const OWN_BOOK = 9741;
const FOREIGN_BOOK = 9742;

let srv; let dict;

test.before(async () => {
  bootstrap();
  const { db } = require('../../db/schema');
  for (const u of [ME, OTHER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(u);
  seedBook({ id: OWN_BOOK, name: 'Eigen', user: ME, owner: ME, now: NOW });
  seedBook({ id: FOREIGN_BOOK, name: 'Fremd', user: null, owner: OTHER, now: NOW });
  dict = require('../../db/user-dictionary');
  srv = await startApp({
    user: ME,
    mount: (app) => { app.use('/dictionary', require('../../routes/dictionary')); },
  });
});

test.after(() => srv.close());

const entries = async () => (await srv.api('GET', '/dictionary')).json.entries;
const find = (list, word, bookId = null) => list.find(e => e.word === word && e.book_id === bookId);

test('Bearbeiten: Schreibweise und Geltungsbereich, Anlegedatum bleibt', async () => {
  dict.add(ME, { word: 'Chilbii', bookId: 0, lang: '*' });
  const before = find(await entries(), 'Chilbii');
  const r = await srv.api('PUT', '/dictionary', { word: 'Chilbii', bookId: 0, lang: '*', newWord: 'Chilbi', newBookId: OWN_BOOK });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.merged, false);
  const list = await entries();
  assert.equal(find(list, 'Chilbii'), undefined);
  assert.equal(find(list, 'Chilbi', OWN_BOOK).created_at, before.created_at);
});

test('Bearbeiten: Ziel existiert schon → zusammengeführt', async () => {
  dict.add(ME, { word: 'Säli', bookId: 0, lang: '*' });
  dict.add(ME, { word: 'Saeli', bookId: 0, lang: '*' });
  const r = await srv.api('PUT', '/dictionary', { word: 'Saeli', bookId: 0, lang: '*', newWord: 'Säli' });
  assert.equal(r.json.merged, true);
  assert.equal((await entries()).filter(e => e.word === 'Säli' && e.book_id === null).length, 1);
});

test('Bearbeiten: fremdes Ziel-Buch 403, unbekannter Eintrag 404', async () => {
  dict.add(ME, { word: 'Zwerg', bookId: 0, lang: '*' });
  const f = await srv.api('PUT', '/dictionary', { word: 'Zwerg', newWord: 'Zwerg', newBookId: FOREIGN_BOOK });
  assert.equal(f.status, 403);
  assert.ok(find(await entries(), 'Zwerg'), 'Eintrag unverändert');
  const n = await srv.api('PUT', '/dictionary', { word: 'Gibtsnicht', newWord: 'X' });
  assert.equal(n.status, 404);
  assert.equal(n.json.error_code, 'DICT_ENTRY_NOT_FOUND');
});

test('Import: neu / schon da / zu lang, Ziel-Buch geprüft', async () => {
  dict.add(ME, { word: 'Vorhanden', bookId: OWN_BOOK, lang: '*' });
  const r = await srv.api('POST', '/dictionary/import', {
    words: ['Neuwort', 'Vorhanden', '  ', 'x'.repeat(81), 'Neuwort', 'Zweitwort'], bookId: OWN_BOOK,
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual({ added: r.json.added, skipped: r.json.skipped, invalid: r.json.invalid }, { added: 2, skipped: 1, invalid: 1 });
  assert.ok(find(await entries(), 'Zweitwort', OWN_BOOK));
  const f = await srv.api('POST', '/dictionary/import', { words: ['A'], bookId: FOREIGN_BOOK });
  assert.equal(f.status, 403);
});

test('covered_by: Genitiv neben Nomen, Buch-Eintrag neben globalem — nicht umgekehrt', async () => {
  dict.add(ME, { word: 'Gisler', bookId: 0, lang: '*' });
  dict.add(ME, { word: 'Gislers', bookId: 0, lang: '*' });
  dict.add(ME, { word: 'gmögig', bookId: 0, lang: '*' });
  dict.add(ME, { word: 'gmögigs', bookId: 0, lang: '*' });
  dict.add(ME, { word: 'Gisler', bookId: OWN_BOOK, lang: '*' });
  const list = await entries();
  assert.equal(find(list, 'Gislers').covered_by, 'Gisler');
  assert.equal(find(list, 'Gisler', OWN_BOOK).covered_by, 'Gisler');
  assert.equal(find(list, 'Gisler').covered_by, null, 'globaler Eintrag bleibt');
  assert.equal(find(list, 'gmögigs').covered_by, null, 'kleingeschrieben = kein Nomen, kein Genitiv');
});

test('Anlegen normalisiert auf NFC', async () => {
  const nfd = 'Bärlauchwald'.normalize('NFD');
  await srv.api('POST', '/dictionary', { word: nfd, bookId: 0, lang: '*' });
  assert.ok(find(await entries(), 'Bärlauchwald'));
});

test('Nutzungs-Event dictionary.change: Aktion und Geltungsbereich, nie das Wort', async () => {
  const { db } = require('../../db/schema');
  const events = () => db.prepare("SELECT book_id, meta_json FROM usage_events WHERE user_email = ? AND event = 'dictionary.change' ORDER BY id")
    .all(ME).map(r => ({ book: r.book_id, ...JSON.parse(r.meta_json) }));
  const before = events().length;
  assert.equal((await srv.api('POST', '/dictionary', { word: 'Znüni', bookId: OWN_BOOK })).status, 200);
  assert.equal((await srv.api('POST', '/dictionary/import', { words: ['Zvieri', 'Gipfeli'] })).status, 200);
  assert.equal((await srv.api('DELETE', '/dictionary', { word: 'Znüni', bookId: OWN_BOOK, lang: '*' })).status, 200);
  assert.deepEqual(events().slice(before), [
    { book: OWN_BOOK, action: 'add', scope: 'book' },
    { book: null, action: 'import', scope: 'all', count: 2 },
    { book: OWN_BOOK, action: 'remove', scope: 'book' },
  ]);
  const raw = db.prepare("SELECT meta_json FROM usage_events WHERE event = 'dictionary.change'").all().map(r => r.meta_json).join();
  assert.ok(!/Znüni|Zvieri|Gipfeli/.test(raw));
});
