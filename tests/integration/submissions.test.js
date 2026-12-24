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
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx, db, cs, srv;

const OWNER = 'autor@test.dev';
const VIEWER = 'leser@test.dev';
const STRANGER = 'fremd@test.dev';
const COAUTHOR = 'mitautorin@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const reqCtx = () => ({ session: { user: { email: OWNER } } });

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  cs = require('../../lib/content-store');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/submissions', require('../../routes/submissions'));
    app.use('/me', require('../../routes/usersettings'));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

let BOOK = 700;
async function seedFixture() {
  const { grantAccess } = require('../../db/book-access');
  for (const e of [OWNER, VIEWER, STRANGER, COAUTHOR]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(e);
  const { bookId } = seedBook({ id: ++BOOK, name: 'Roman', user: OWNER, role: 'owner', now: NOW });
  grantAccess(bookId, VIEWER, 'viewer', OWNER);
  grantAccess(bookId, COAUTHOR, 'editor', OWNER);
  const page = await cs.createPage({ book_id: bookId, name: 'Anfang', html: '<p>Es war einmal.</p>' }, reqCtx());
  return { bookId, page };
}

const snapshotCount = (bookId) => db.prepare('SELECT COUNT(*) AS n FROM book_snapshots WHERE book_id = ?').get(bookId).n;

test('Einreichung: anlegen, lesen, ändern, löschen — ACL je Rolle', async () => {
  const { bookId } = await seedFixture();
  const body = { recipient: '  Agentur Nord  ', kind: 'agentur', status: 'gesendet', sent_on: '2026-03-02',
    follow_up_on: '2026-05-02', materials: ['leseprobe', 'expose'], notes: 'Erste Runde' };

  assert.equal((await srv.api('POST', `/submissions/${bookId}`, body, { as: VIEWER })).status, 403);
  assert.equal((await srv.api('GET', `/submissions/${bookId}`, null, { as: STRANGER })).status, 403);

  const created = await srv.api('POST', `/submissions/${bookId}`, body);
  assert.equal(created.status, 201, JSON.stringify(created.json));
  assert.equal(created.json.recipient, 'Agentur Nord');
  assert.deepEqual(created.json.materials, ['expose', 'leseprobe'], 'Unterlagen in Katalog-Reihenfolge');
  assert.equal(created.json.snapshot_id, null, 'ohne freeze keine Fassung');

  const list = await srv.api('GET', `/submissions/${bookId}`, null, { as: VIEWER });
  assert.equal(list.status, 200);
  assert.equal(list.json.submissions.length, 1);

  const patched = await srv.api('PATCH', `/submissions/${bookId}/${created.json.id}`, { status: 'absage', response_on: '2026-04-01' });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.status, 'absage');
  assert.equal(patched.json.notes, 'Erste Runde', 'Teil-Update lässt fehlende Felder stehen');

  assert.equal((await srv.api('DELETE', `/submissions/${bookId}/${created.json.id}`, null, { as: VIEWER })).status, 403);
  assert.equal((await srv.api('DELETE', `/submissions/${bookId}/${created.json.id}`)).status, 200);
  assert.equal((await srv.api('DELETE', `/submissions/${bookId}/${created.json.id}`)).status, 404);
});

test('Einreichung: Validierung', async () => {
  const { bookId } = await seedFixture();
  const bad = async (body, field) => {
    const r = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'X', ...body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.params.field, field);
  };
  await bad({ recipient: '   ' }, 'recipient');
  await bad({ kind: 'freund' }, 'kind');
  await bad({ status: 'vielleicht' }, 'status');
  await bad({ sent_on: '2026-02-30' }, 'sent_on');
  await bad({ follow_up_on: '02.03.2026' }, 'follow_up_on');
  await bad({ materials: ['geld'] }, 'materials');
  const r = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'X' });
  assert.equal(r.status, 201);
  assert.equal(r.json.kind, 'agentur');
  assert.equal(r.json.status, 'gesendet');
});

test('Einreichung: Datumsreihenfolge — Nachfassen/Antwort nicht vor dem Versand, auch beim Teil-Update', async () => {
  const { bookId } = await seedFixture();
  const early = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'X', sent_on: '2026-03-01', response_on: '2026-02-01' });
  assert.equal(early.status, 400);
  assert.equal(early.json.error_code, 'SUBMISSION_DATE_ORDER');
  assert.equal(early.json.params.field, 'response_on');

  const ok = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'X', sent_on: '2026-03-01', follow_up_on: '2026-04-01' });
  assert.equal(ok.status, 201);
  // Nur das Versanddatum ändern: der gespeicherte Nachfass-Termin läge davor.
  const later = await srv.api('PATCH', `/submissions/${bookId}/${ok.json.id}`, { sent_on: '2026-05-01' });
  assert.equal(later.status, 400);
  assert.equal(later.json.params.field, 'follow_up_on');
  const same = await srv.api('PATCH', `/submissions/${bookId}/${ok.json.id}`, { response_on: '2026-03-01' });
  assert.equal(same.status, 200, 'Antwort am Versandtag ist erlaubt');
});

test('Einreichung: überholter Stand beim Speichern → 409 mit dem aktuellen Stand', async () => {
  const { bookId } = await seedFixture();
  const r = (await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Agentur Süd' })).json;
  // Mitautorin speichert zuerst.
  await new Promise(res => setTimeout(res, 5));
  const theirs = await srv.api('PATCH', `/submissions/${bookId}/${r.id}`,
    { notes: 'Telefoniert', expected_updated_at: r.updated_at }, { as: COAUTHOR });
  assert.equal(theirs.status, 200);
  assert.notEqual(theirs.json.updated_at, r.updated_at);

  const mine = await srv.api('PATCH', `/submissions/${bookId}/${r.id}`, { status: 'absage', expected_updated_at: r.updated_at });
  assert.equal(mine.status, 409);
  assert.equal(mine.json.error_code, 'SUBMISSION_CONFLICT');
  assert.equal(mine.json.submission.notes, 'Telefoniert');
  assert.equal((await srv.api('GET', `/submissions/${bookId}`)).json.submissions[0].status, 'gesendet', 'nichts überschrieben');

  // Mit dem frischen Stand geht es durch; ohne das Feld gilt «letzter gewinnt».
  const retry = await srv.api('PATCH', `/submissions/${bookId}/${r.id}`, { status: 'absage', expected_updated_at: mine.json.submission.updated_at });
  assert.equal(retry.status, 200);
  assert.equal((await srv.api('PATCH', `/submissions/${bookId}/${r.id}`, { notes: 'y' })).status, 200);
});

test('Einreichung: Konflikt, der während des Einfrierens entsteht, endet als 409 statt still zu überschreiben', async () => {
  const { bookId } = await seedFixture();
  const r = (await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Agentur Ost', status: 'geplant' })).json;
  // Während _freezePayload (async) den Text sammelt, speichert ein anderer Tab.
  const orig = cs.loadBook;
  cs.loadBook = async (...args) => {
    db.prepare("UPDATE book_submissions SET notes = 'Anderer Tab', updated_at = '2099-01-01T00:00:00.000Z' WHERE id = ?").run(r.id);
    return orig.apply(cs, args);
  };
  let res;
  try {
    res = await srv.api('PATCH', `/submissions/${bookId}/${r.id}`,
      { status: 'gesendet', freeze: true, expected_updated_at: r.updated_at });
  } finally { cs.loadBook = orig; }
  assert.equal(res.status, 409);
  assert.equal(res.json.error_code, 'SUBMISSION_CONFLICT');
  assert.equal(res.json.submission.notes, 'Anderer Tab');
  const row = (await srv.api('GET', `/submissions/${bookId}`)).json.submissions[0];
  assert.equal(row.status, 'geplant', 'nichts überschrieben');
  assert.equal(row.snapshot_id, null);
  assert.equal(snapshotCount(bookId), 0, 'keine Fassung für einen abgelehnten Stand');
});

test('Fassung: «zurückgezogen» und «keine Antwort» frieren nicht ein, Versand-Status schon', async () => {
  const { bookId } = await seedFixture();
  const w = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Zurück', status: 'zurueckgezogen', freeze: true });
  assert.equal(w.json.snapshot_id, null);
  const plan = (await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Still', status: 'geplant' })).json;
  const k = await srv.api('PATCH', `/submissions/${bookId}/${plan.id}`, { status: 'keine_antwort', freeze: true });
  assert.equal(k.json.snapshot_id, null);
  assert.equal(snapshotCount(bookId), 0);
  const z = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Ja', status: 'zusage', freeze: true });
  assert.ok(z.json.snapshot_id);
});

test('Fassung festhalten: neu, dann wiederverwendet, nach Textänderung neu; Löschen nullt den Verweis', async () => {
  const { bookId, page } = await seedFixture();
  const a = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Verlag A', kind: 'verlag', freeze: true });
  assert.equal(a.status, 201);
  assert.ok(a.json.snapshot_id, 'Fassung eingefroren');
  assert.equal(a.json.snapshot_seq, 1);
  assert.equal(db.prepare('SELECT label FROM book_snapshots WHERE id = ?').get(a.json.snapshot_id).label, 'Verlag A');

  const b = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Verlag B', kind: 'verlag', freeze: true });
  assert.equal(b.json.snapshot_id, a.json.snapshot_id, 'unveränderter Text → dieselbe Fassung');
  assert.equal(snapshotCount(bookId), 1);

  const geplant = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Später', status: 'geplant', freeze: true });
  assert.equal(geplant.json.snapshot_id, null, 'geplant friert nicht ein');

  await cs.savePage(page.id, { html: '<p>Es war einmal, überarbeitet.</p>' }, reqCtx());
  const c = await srv.api('PATCH', `/submissions/${bookId}/${geplant.json.id}`, { status: 'gesendet', freeze: true });
  assert.notEqual(c.json.snapshot_id, a.json.snapshot_id, 'geänderter Text → neue Fassung');
  assert.equal(snapshotCount(bookId), 2);

  const again = await srv.api('PATCH', `/submissions/${bookId}/${geplant.json.id}`, { notes: 'x', freeze: true });
  assert.equal(again.json.snapshot_id, c.json.snapshot_id, 'vorhandene Fassung bleibt, kein zweites Einfrieren');

  db.prepare('DELETE FROM book_snapshots WHERE id = ?').run(a.json.snapshot_id);
  const list = (await srv.api('GET', `/submissions/${bookId}`)).json.submissions;
  const byName = Object.fromEntries(list.map(s => [s.recipient, s]));
  assert.equal(byName['Verlag A'].snapshot_id, null);
  assert.equal(byName['Verlag B'].snapshot_id, null);
});

test('Sprint: speichern, Server rechnet die Dauer, Statistik liefert ihn', async () => {
  const { bookId } = await seedFixture();
  const start = new Date(Date.now() - 25 * 60 * 1000);
  const end = new Date(start.getTime() + 25 * 60 * 1000);
  const ok = await srv.api('POST', '/me/sprints', {
    book_id: bookId, started_at: start.toISOString(), ended_at: end.toISOString(),
    planned_seconds: 1500, goal_chars: null, chars_start: 1000, chars_end: 2400, seconds: 99999,
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const row = db.prepare('SELECT * FROM writing_sprints WHERE id = ?').get(ok.json.id);
  assert.equal(row.seconds, 1500, 'Dauer aus Start/Ende, nicht aus dem Body');
  assert.equal(row.user_email, OWNER);

  const hist = await srv.api('GET', '/me/profile-stats-history');
  assert.equal(hist.status, 200);
  assert.equal(hist.json.sprints.length, 1);
  // Die Zeichen zählt der Server aus den eigenen Revisionen im Sprint-Fenster
  // (docs/my-stats.md#sprints); das `chars_end` des Clients zählt nicht. Die
  // Fixture speichert im Fenster nichts → 0 netto, Bilanz = Server-Zahl.
  assert.equal(ok.json.chars, 0, 'Client-chars_end zählt nicht');
  assert.equal(hist.json.sprints[0].chars_end - hist.json.sprints[0].chars_start, ok.json.chars);
});

test('Sprint: Ablehnungen', async () => {
  const { bookId } = await seedFixture();
  const start = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const end = new Date().toISOString();
  const base = { book_id: bookId, started_at: start, ended_at: end, planned_seconds: 600, chars_start: 0, chars_end: 10 };

  assert.equal((await srv.api('POST', '/me/sprints', base, { as: VIEWER })).status, 403, 'viewer schreibt nicht');
  const short = await srv.api('POST', '/me/sprints', { ...base, started_at: new Date(Date.now() - 30 * 1000).toISOString() });
  assert.equal(short.json.error_code, 'SPRINT_TOO_SHORT');
  const noGoal = await srv.api('POST', '/me/sprints', { ...base, planned_seconds: null });
  assert.equal(noGoal.json.params.field, 'goal');
  const future = await srv.api('POST', '/me/sprints', { ...base, ended_at: new Date(Date.now() + 3600e3).toISOString() });
  assert.equal(future.json.params.field, 'ended_at');
  const neg = await srv.api('POST', '/me/sprints', { ...base, chars_start: -1 });
  assert.equal(neg.json.params.field, 'chars_start');
  assert.equal((await srv.api('POST', '/me/sprints', { ...base, book_id: 'x' })).json.error_code, 'INVALID_BOOK_ID');
});

test('Einreichung: scheitert das Einfrieren, bleibt keine halbe Einreichung zurück', async () => {
  const { bookId } = await seedFixture();
  const snapshots = require('../../db/book-snapshots');
  const orig = snapshots.createSnapshot;
  snapshots.createSnapshot = () => { throw new Error('Platte voll'); };
  try {
    const r = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Agentur Süd', freeze: true });
    assert.equal(r.status, 500);
  } finally { snapshots.createSnapshot = orig; }
  const list = (await srv.api('GET', `/submissions/${bookId}`)).json.submissions;
  assert.equal(list.length, 0, 'ein erneuter Klick auf Speichern legt sonst eine Dublette an');
  assert.equal(snapshotCount(bookId), 0);
});

test('Sprint: derselbe Sprint aus zwei Tabs wird einmal gespeichert', async () => {
  const { bookId } = await seedFixture();
  const start = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  const body = { book_id: bookId, started_at: start, ended_at: new Date().toISOString(), planned_seconds: 900, chars_start: 10, chars_end: 400 };
  const a = await srv.api('POST', '/me/sprints', body);
  const b = await srv.api('POST', '/me/sprints', { ...body, ended_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(a.status, 201);
  assert.equal(b.status, 200, 'zweiter Tab: schon gespeichert');
  assert.equal(b.json.id, a.json.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM writing_sprints WHERE book_id = ?').get(bookId).n, 1);
  // Ein anderes Konto mit zufällig gleichem Start ist ein eigener Sprint.
  const c = await srv.api('POST', '/me/sprints', body, { as: COAUTHOR });
  assert.equal(c.status, 201);
});

test('Sprint: Mitautorin sieht ihre Sprints im fremden Buch in «Meine Statistik»', async () => {
  const { bookId } = await seedFixture();
  const start = new Date(Date.now() - 30 * 60 * 1000);
  const r = await srv.api('POST', '/me/sprints', {
    book_id: bookId, started_at: start.toISOString(), ended_at: new Date(start.getTime() + 15 * 60 * 1000).toISOString(),
    planned_seconds: 900, chars_start: 0, chars_end: 300,
  }, { as: COAUTHOR });
  assert.equal(r.status, 201);
  const hist = await srv.api('GET', '/me/profile-stats-history', null, { as: COAUTHOR });
  assert.equal(hist.status, 200);
  const mine = hist.json.sprints.filter(s => s.book_id === bookId);
  assert.equal(mine.length, 1, 'Sprint im Buch, das ihr nicht gehört');
  // Der Besitzer sieht den Sprint der Mitautorin nicht.
  const own = (await srv.api('GET', '/me/profile-stats-history')).json.sprints.filter(s => s.book_id === bookId);
  assert.equal(own.length, 0);
});
