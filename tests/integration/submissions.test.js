'use strict';
// Integration: Einreichungen (routes/submissions.js) und Schreibsprints
// (routes/usersettings/sprints.js + /me/profile-stats-history).
//   - ACL: viewer liest, editor schreibt; fremdes Buch 403
//   - Validierung (Pflichtfeld, Enums, Kalendertage, Unterlagen)
//   - Fassung festhalten: neu einfrieren, bei unverändertem Text wiederverwenden,
//     gelöschte Fassung nimmt die Einreichung nicht mit (SET NULL)
//   - Sprint: Dauer rechnet der Server, zu kurz/ohne Ziel abgelehnt, Statistik liest ihn

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const { bootstrap } = require('./_helpers/setup');

let ctx, db, cs, server, baseUrl;
let sessionUser;

const OWNER = 'autor@test.dev';
const VIEWER = 'leser@test.dev';
const STRANGER = 'fremd@test.dev';
const COAUTHOR = 'mitautorin@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const reqCtx = () => ({ session: { user: { email: OWNER } } });

async function api(method, path, body, user = OWNER) {
  sessionUser = user;
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, opts);
  let json = null;
  try { json = await res.json(); } catch (_) {}
  return { status: res.status, json };
}

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  cs = require('../../lib/content-store');
  const app = express();
  app.use((req, _res, next) => { req.session = { user: { email: sessionUser } }; next(); });
  app.use('/submissions', require('../../routes/submissions'));
  app.use('/me', require('../../routes/usersettings'));
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server?.close(); ctx.cleanup(); });

let BOOK = 700;
async function seedBook() {
  const bookId = ++BOOK;
  const { grantAccess } = require('../../db/book-access');
  for (const e of [OWNER, VIEWER, STRANGER, COAUTHOR]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(e);
  db.prepare('INSERT INTO books (book_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(bookId, 'Roman', NOW, NOW);
  grantAccess(bookId, OWNER, 'owner', OWNER);
  grantAccess(bookId, VIEWER, 'viewer', OWNER);
  grantAccess(bookId, COAUTHOR, 'editor', OWNER);
  const page = await cs.createPage({ book_id: bookId, name: 'Anfang', html: '<p>Es war einmal.</p>' }, reqCtx());
  return { bookId, page };
}

const snapshotCount = (bookId) => db.prepare('SELECT COUNT(*) AS n FROM book_snapshots WHERE book_id = ?').get(bookId).n;

test('Einreichung: anlegen, lesen, ändern, löschen — ACL je Rolle', async () => {
  const { bookId } = await seedBook();
  const body = { recipient: '  Agentur Nord  ', kind: 'agentur', status: 'gesendet', sent_on: '2026-03-02',
    follow_up_on: '2026-05-02', materials: ['leseprobe', 'expose'], notes: 'Erste Runde' };

  assert.equal((await api('POST', `/submissions/${bookId}`, body, VIEWER)).status, 403);
  assert.equal((await api('GET', `/submissions/${bookId}`, undefined, STRANGER)).status, 403);

  const created = await api('POST', `/submissions/${bookId}`, body);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.recipient, 'Agentur Nord');
  assert.deepEqual(created.json.materials, ['expose', 'leseprobe'], 'Unterlagen in Katalog-Reihenfolge');
  assert.equal(created.json.snapshot_id, null, 'ohne freeze keine Fassung');

  const list = await api('GET', `/submissions/${bookId}`, undefined, VIEWER);
  assert.equal(list.status, 200);
  assert.equal(list.json.submissions.length, 1);

  const patched = await api('PATCH', `/submissions/${bookId}/${created.json.id}`, { status: 'absage', response_on: '2026-04-01' });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.status, 'absage');
  assert.equal(patched.json.notes, 'Erste Runde', 'Teil-Update lässt fehlende Felder stehen');

  assert.equal((await api('DELETE', `/submissions/${bookId}/${created.json.id}`, undefined, VIEWER)).status, 403);
  assert.equal((await api('DELETE', `/submissions/${bookId}/${created.json.id}`)).status, 200);
  assert.equal((await api('DELETE', `/submissions/${bookId}/${created.json.id}`)).status, 404);
});

test('Einreichung: Validierung', async () => {
  const { bookId } = await seedBook();
  const bad = async (body, field) => {
    const r = await api('POST', `/submissions/${bookId}`, { recipient: 'X', ...body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.params.field, field);
  };
  await bad({ recipient: '   ' }, 'recipient');
  await bad({ kind: 'freund' }, 'kind');
  await bad({ status: 'vielleicht' }, 'status');
  await bad({ sent_on: '2026-02-30' }, 'sent_on');
  await bad({ follow_up_on: '02.03.2026' }, 'follow_up_on');
  await bad({ materials: ['geld'] }, 'materials');
  const r = await api('POST', `/submissions/${bookId}`, { recipient: 'X' });
  assert.equal(r.status, 201);
  assert.equal(r.json.kind, 'agentur');
  assert.equal(r.json.status, 'gesendet');
});

test('Fassung festhalten: neu, dann wiederverwendet, nach Textänderung neu; Löschen nullt den Verweis', async () => {
  const { bookId, page } = await seedBook();
  const a = await api('POST', `/submissions/${bookId}`, { recipient: 'Verlag A', kind: 'verlag', freeze: true });
  assert.equal(a.status, 201);
  assert.ok(a.json.snapshot_id, 'Fassung eingefroren');
  assert.equal(a.json.snapshot_seq, 1);
  assert.equal(db.prepare('SELECT label FROM book_snapshots WHERE id = ?').get(a.json.snapshot_id).label, 'Verlag A');

  const b = await api('POST', `/submissions/${bookId}`, { recipient: 'Verlag B', kind: 'verlag', freeze: true });
  assert.equal(b.json.snapshot_id, a.json.snapshot_id, 'unveränderter Text → dieselbe Fassung');
  assert.equal(snapshotCount(bookId), 1);

  const geplant = await api('POST', `/submissions/${bookId}`, { recipient: 'Später', status: 'geplant', freeze: true });
  assert.equal(geplant.json.snapshot_id, null, 'geplant friert nicht ein');

  await cs.savePage(page.id, { html: '<p>Es war einmal, überarbeitet.</p>' }, reqCtx());
  const c = await api('PATCH', `/submissions/${bookId}/${geplant.json.id}`, { status: 'gesendet', freeze: true });
  assert.notEqual(c.json.snapshot_id, a.json.snapshot_id, 'geänderter Text → neue Fassung');
  assert.equal(snapshotCount(bookId), 2);

  const again = await api('PATCH', `/submissions/${bookId}/${geplant.json.id}`, { notes: 'x', freeze: true });
  assert.equal(again.json.snapshot_id, c.json.snapshot_id, 'vorhandene Fassung bleibt, kein zweites Einfrieren');

  db.prepare('DELETE FROM book_snapshots WHERE id = ?').run(a.json.snapshot_id);
  const list = (await api('GET', `/submissions/${bookId}`)).json.submissions;
  const byName = Object.fromEntries(list.map(s => [s.recipient, s]));
  assert.equal(byName['Verlag A'].snapshot_id, null);
  assert.equal(byName['Verlag B'].snapshot_id, null);
});

test('Sprint: speichern, Server rechnet die Dauer, Statistik liefert ihn', async () => {
  const { bookId } = await seedBook();
  const start = new Date(Date.now() - 25 * 60 * 1000);
  const end = new Date(start.getTime() + 25 * 60 * 1000);
  const ok = await api('POST', '/me/sprints', {
    book_id: bookId, started_at: start.toISOString(), ended_at: end.toISOString(),
    planned_seconds: 1500, goal_chars: null, chars_start: 1000, chars_end: 2400, seconds: 99999,
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const row = db.prepare('SELECT * FROM writing_sprints WHERE id = ?').get(ok.json.id);
  assert.equal(row.seconds, 1500, 'Dauer aus Start/Ende, nicht aus dem Body');
  assert.equal(row.user_email, OWNER);

  const hist = await api('GET', '/me/profile-stats-history');
  assert.equal(hist.status, 200);
  assert.equal(hist.json.sprints.length, 1);
  assert.equal(hist.json.sprints[0].chars_end - hist.json.sprints[0].chars_start, 1400);
});

test('Sprint: Ablehnungen', async () => {
  const { bookId } = await seedBook();
  const start = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const end = new Date().toISOString();
  const base = { book_id: bookId, started_at: start, ended_at: end, planned_seconds: 600, chars_start: 0, chars_end: 10 };

  assert.equal((await api('POST', '/me/sprints', base, VIEWER)).status, 403, 'viewer schreibt nicht');
  const short = await api('POST', '/me/sprints', { ...base, started_at: new Date(Date.now() - 30 * 1000).toISOString() });
  assert.equal(short.json.error_code, 'SPRINT_TOO_SHORT');
  const noGoal = await api('POST', '/me/sprints', { ...base, planned_seconds: null });
  assert.equal(noGoal.json.params.field, 'goal');
  const future = await api('POST', '/me/sprints', { ...base, ended_at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(future.json.params.field, 'ended_at');
  const neg = await api('POST', '/me/sprints', { ...base, chars_end: -1 });
  assert.equal(neg.json.params.field, 'chars_end');
  assert.equal((await api('POST', '/me/sprints', { ...base, book_id: 'x' })).json.error_code, 'INVALID_BOOK_ID');
});

test('Einreichung: scheitert das Einfrieren, bleibt keine halbe Einreichung zurück', async () => {
  const { bookId } = await seedBook();
  const snapshots = require('../../db/book-snapshots');
  const orig = snapshots.createSnapshot;
  snapshots.createSnapshot = () => { throw new Error('Platte voll'); };
  try {
    const r = await api('POST', `/submissions/${bookId}`, { recipient: 'Agentur Süd', freeze: true });
    assert.equal(r.status, 500);
  } finally { snapshots.createSnapshot = orig; }
  const list = (await api('GET', `/submissions/${bookId}`)).json.submissions;
  assert.equal(list.length, 0, 'ein erneuter Klick auf Speichern legt sonst eine Dublette an');
  assert.equal(snapshotCount(bookId), 0);
});

test('Sprint: derselbe Sprint aus zwei Tabs wird einmal gespeichert', async () => {
  const { bookId } = await seedBook();
  const start = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const body = { book_id: bookId, started_at: start, ended_at: new Date().toISOString(), planned_seconds: 900, chars_start: 10, chars_end: 400 };
  const a = await api('POST', '/me/sprints', body);
  const b = await api('POST', '/me/sprints', { ...body, ended_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(a.status, 201);
  assert.equal(b.status, 200, 'zweiter Tab: schon gespeichert');
  assert.equal(b.json.id, a.json.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM writing_sprints WHERE book_id = ?').get(bookId).n, 1);
  // Ein anderes Konto mit zufällig gleichem Start ist ein eigener Sprint.
  const c = await api('POST', '/me/sprints', body, COAUTHOR);
  assert.equal(c.status, 201);
});

test('Sprint: Mitautorin sieht ihre Sprints im fremden Buch in «Meine Statistik»', async () => {
  const { bookId } = await seedBook();
  const start = new Date(Date.now() - 30 * 60 * 1000);
  const r = await api('POST', '/me/sprints', {
    book_id: bookId, started_at: start.toISOString(), ended_at: new Date(start.getTime() + 15 * 60 * 1000).toISOString(),
    planned_seconds: 900, chars_start: 0, chars_end: 300,
  }, COAUTHOR);
  assert.equal(r.status, 201);
  const hist = await api('GET', '/me/profile-stats-history', undefined, COAUTHOR);
  assert.equal(hist.status, 200);
  const mine = hist.json.sprints.filter(s => s.book_id === bookId);
  assert.equal(mine.length, 1, 'Sprint im Buch, das ihr nicht gehört');
  // Der Besitzer sieht den Sprint der Mitautorin nicht.
  const own = (await api('GET', '/me/profile-stats-history')).json.sprints.filter(s => s.book_id === bookId);
  assert.equal(own.length, 0);
});
