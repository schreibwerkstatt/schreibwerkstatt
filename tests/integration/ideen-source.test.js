'use strict';
// Herkunft einer Idee an den Schreibrouten (routes/ideen.js, Tabelle
// idea_sources, SSoT lib/ideen-status.js#IDEE_SOURCE_KINDS):
//   * POST mit `source` speichert die Herkunft, Board und Antwort liefern sie
//     als `sources`.
//   * Gleicher Befund (kind + ref) derselben Person im selben Buch: keine
//     zweite Idee, sondern die vorhandene mit `duplicate: true`.
//   * Anderer User bzw. anderer Schlüssel legt an; ohne `ref` keine Sperre.
//   * Ungültige Herkunft verhindert nie das Anlegen: Art unbekannt → ohne
//     Herkunft, Schlüssel zu lang → ohne Schlüssel.
//   * Zusammenführen: die Herkunft aller Teile zieht ins Ziel, die
//     Dubletten-Sperre greift danach weiter.
//   * Undo eines Löschens (`restore.sources`) bringt alle Einträge zurück.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx;
let db;
let srv;

const ME = 'autor@test.dev';
const CO = 'ko@test.dev';
const BOOK = 9401;
const CHAPTER = 9411;
const NOW = '2026-01-01T00:00:00.000Z';

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  srv = await startApp({ user: ME, mount: (app) => {
    app.use('/ideen', require('../../routes/ideen'));
  } });
});
test.after(async () => {
  await srv?.close();
  ctx.cleanup();
});

test.beforeEach(() => {
  srv.user = ME;
  for (const t of ['idea_sources', 'idea_links', 'ideen', 'book_settings', 'book_access']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  ctx.dbSeed._wipeDb?.();
  db.prepare('DELETE FROM pages').run();
  db.prepare('DELETE FROM chapters').run();
  db.prepare('DELETE FROM books').run();
  seedBook({ id: BOOK, name: 'Buch', user: ME, now: NOW });
  db.prepare(`INSERT INTO app_users (email, global_role, created_at) VALUES (?, 'user', ?) ON CONFLICT(email) DO NOTHING`).run(CO, NOW);
  require('../../db/book-access').grantAccess(BOOK, CO, 'editor', ME);
  db.prepare('INSERT INTO chapters (chapter_id, book_id, chapter_name, position, updated_at) VALUES (?, ?, ?, 0, ?)')
    .run(CHAPTER, BOOK, 'Kapitel', NOW);
  const insPage = db.prepare('INSERT INTO pages (page_id, book_id, chapter_id, page_name, updated_at) VALUES (?, ?, ?, ?, ?)');
  insPage.run(9421, BOOK, CHAPTER, 'A', NOW);
  insPage.run(9422, BOOK, CHAPTER, 'B', NOW);
});

const post = (body) => srv.api('POST', '/ideen', { book_id: BOOK, chapter_id: CHAPTER, content: 'Zeitangabe prüfen', ...body });
const kinds = (row) => row.sources.map(s => s.kind);
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

test('POST mit source: Herkunft steht in Antwort und Board', async () => {
  const r = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.sources.length, 1);
  assert.equal(r.json.sources[0].kind, 'continuity');
  assert.equal(r.json.sources[0].ref, 'issue:7');
  assert.match(r.json.sources[0].created_at, /^\d{4}-\d{2}-\d{2}T.*Z$/);
  assert.equal(r.json.duplicate, undefined);
  const board = await srv.api('GET', `/ideen/board?book_id=${BOOK}`);
  assert.deepEqual(kinds(board.json.ideen[0]), ['continuity']);
  const list = await srv.api('GET', `/ideen?chapter_id=${CHAPTER}`);
  assert.deepEqual(kinds(list.json[0]), ['continuity']);
});

test('POST ohne source: von Hand, sources leer', async () => {
  const r = await post({});
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.sources, []);
});

test('Gleicher Befund zweimal: vorhandene Idee mit duplicate, keine zweite Zeile', async () => {
  const a = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  const b = await post({ content: 'anders formuliert', source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal(b.status, 200);
  assert.equal(b.json.id, a.json.id);
  assert.equal(b.json.duplicate, true);
  assert.equal(b.json.content, 'Zeitangabe prüfen');
  assert.equal(count('ideen'), 1);
  assert.equal(count('idea_sources'), 1);
});

test('Sperre gilt je Person, je Schlüssel und nur mit Schlüssel', async () => {
  await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal((await post({ source: { kind: 'continuity', ref: 'issue:8' } })).json.duplicate, undefined);
  assert.equal((await post({ source: { kind: 'redundancy', ref: 'issue:7' } })).json.duplicate, undefined);
  assert.equal((await post({ source: { kind: 'chat_ideen' } })).json.duplicate, undefined);
  assert.equal((await post({ source: { kind: 'chat_ideen' } })).json.duplicate, undefined);
  srv.user = CO;
  const co = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal(co.status, 200);
  assert.equal(co.json.duplicate, undefined);
  assert.equal(count('ideen'), 6);
});

test('Ungültige Herkunft verhindert nie das Anlegen', async () => {
  for (const source of [{ kind: 'quatsch' }, { ref: 'x' }, 'continuity', 42]) {
    const r = await post({ source });
    assert.equal(r.status, 200, JSON.stringify(source));
    assert.deepEqual(r.json.sources, [], JSON.stringify(source));
  }
  const long = await post({ source: { kind: 'continuity', ref: 'x'.repeat(201) } });
  assert.equal(long.status, 200);
  assert.deepEqual(long.json.sources.map(s => [s.kind, s.ref]), [['continuity', null]]);
  assert.equal(count('ideen'), 5);
});

test('Zusammenführen: Herkunft aller Teile zieht ins Ziel, Sperre greift weiter', async () => {
  const hand = await post({ content: 'von Hand' });
  const chat = await post({ content: 'aus dem Chat', source: { kind: 'chat_book', ref: 'msg:5:0' } });
  const befund = await post({ content: 'aus der Prüfung', source: { kind: 'continuity', ref: 'issue:7' } });
  const m = await srv.api('POST', `/ideen/${hand.json.id}/merge`, { source_ids: [chat.json.id, befund.json.id] });
  assert.equal(m.status, 200);
  assert.deepEqual(kinds(m.json.idee), ['chat_book', 'continuity']);
  assert.equal(count('idea_sources'), 2);
  const board = await srv.api('GET', `/ideen/board?book_id=${BOOK}`);
  assert.deepEqual(board.json.ideen.map(i => [i.id, kinds(i)]), [[hand.json.id, ['chat_book', 'continuity']]]);
  // Derselbe Befund ein zweites Mal: landet bei der zusammengeführten Idee.
  const again = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal(again.json.id, hand.json.id);
  assert.equal(again.json.duplicate, true);
  assert.equal(count('ideen'), 1);
});

test('Löschen nimmt die Herkunft mit (CASCADE)', async () => {
  const a = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal((await srv.api('DELETE', `/ideen/${a.json.id}`)).status, 200);
  assert.equal(count('idea_sources'), 0);
});

test('Undo eines Löschens bringt alle Einträge samt Schlüssel und Zeitpunkt zurück', async () => {
  const a = await post({ source: { kind: 'chapter_review', ref: 'h:c1:abc' } });
  const b = await post({ source: { kind: 'chat_plot', ref: 'msg:9:1' } });
  const m = await srv.api('POST', `/ideen/${a.json.id}/merge`, { source_ids: [b.json.id] });
  const snap = m.json.idee;
  assert.equal((await srv.api('DELETE', `/ideen/${snap.id}`)).status, 200);
  const r = await post({
    restore: { created_at: snap.created_at, status: 'offen', status_at: null, sort_order: 0, sources: snap.sources },
  });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.id, snap.id);
  assert.deepEqual(r.json.sources, snap.sources);
  assert.equal(r.json.duplicate, undefined);
});

test('Undo: ein inzwischen anderswo festgehaltener Befund kommt ohne Schlüssel zurück', async () => {
  const a = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  assert.equal((await srv.api('DELETE', `/ideen/${a.json.id}`)).status, 200);
  const neu = await post({ source: { kind: 'continuity', ref: 'issue:7' } });
  const r = await post({
    restore: { created_at: a.json.created_at, status: 'offen', sources: [...a.json.sources, { kind: 'kommt_noch' }] },
  });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.id, neu.json.id);
  assert.deepEqual(r.json.sources.map(s => [s.kind, s.ref]), [['continuity', null]]);
});
