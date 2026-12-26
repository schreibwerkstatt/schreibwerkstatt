'use strict';
// Integration: Verlauf einer Einreichung (routes/submission-events.js,
// db/submission-events.js) und die Felder Link, E-Mail, Einsendeschluss.
// Statuswechsel schreibt der Server mit, Nachfassen/Nachreichen/Notizen trägt der
// User ein; beim Nachreichen gilt danach der neue Textstand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

let ctx, db, cs, srv;
const OWNER = 'autor@test.dev';
const VIEWER = 'leser@test.dev';
const NOW = '2026-01-01T00:00:00.000Z';
const reqCtx = () => ({ session: { user: { email: OWNER } } });

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  cs = require('../../lib/content-store');
  srv = await startApp({ user: OWNER, mount: (app) => {
    app.use('/submissions', require('../../routes/submissions'));
    app.use('/submissions', require('../../routes/submission-events'));
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

let BOOK = 750;
async function fixture() {
  for (const e of [OWNER, VIEWER]) db.prepare('INSERT OR IGNORE INTO app_users (email) VALUES (?)').run(e);
  const { bookId } = seedBook({ id: ++BOOK, name: 'Roman', user: OWNER, role: 'owner', now: NOW });
  require('../../db/book-access').grantAccess(bookId, VIEWER, 'viewer', OWNER);
  const page = await cs.createPage({ book_id: bookId, name: 'Anfang', html: '<p>Es war einmal.</p>' }, reqCtx());
  return { bookId, page };
}
const create = async (bookId, body) => {
  const r = await srv.api('POST', `/submissions/${bookId}`, { recipient: 'Agentur', ...body });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
};
const patch = async (bookId, id, body) => {
  const r = await srv.api('PATCH', `/submissions/${bookId}/${id}`, body);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
};
const url = (bookId, id) => `/submissions/${bookId}/${id}/events`;
const events = async (bookId, id) => (await srv.api('GET', url(bookId, id))).json.events;
const steps = async (bookId, id) => (await events(bookId, id)).map(e => `${e.on_date} ${e.kind}`).reverse();

test('Statuswechsel stehen im Verlauf, ein korrigiertes Datum verschiebt den Eintrag', async () => {
  const { bookId } = await fixture();
  const s = await create(bookId, { status: 'gesendet', sent_on: '2026-03-01' });
  await patch(bookId, s.id, { status: 'angefordert', response_on: '2026-04-01' });
  const last = await patch(bookId, s.id, { status: 'zusage', response_on: '2026-06-01' });
  assert.deepEqual(await steps(bookId, s.id), ['2026-03-01 gesendet', '2026-04-01 angefordert', '2026-06-01 zusage']);
  assert.equal(last.first_response_on, '2026-04-01', 'Antwortzeit zählt bis zur ersten Antwort');

  await patch(bookId, s.id, { sent_on: '2026-03-05' });
  assert.deepEqual(await steps(bookId, s.id), ['2026-03-05 gesendet', '2026-04-01 angefordert', '2026-06-01 zusage']);
  await patch(bookId, s.id, { notes: 'x' });
  assert.equal((await events(bookId, s.id)).length, 3, 'Änderung ohne Schritt schreibt nichts');
});

test('geplant hat noch keinen Verlauf und keine Versanddaten; zurück auf geplant löst die Fassung', async () => {
  const { bookId } = await fixture();
  const p = await create(bookId, { status: 'geplant', sent_on: '2026-03-01', response_on: '2026-04-01' });
  assert.deepEqual([p.sent_on, p.response_on], [null, null]);
  assert.deepEqual(await events(bookId, p.id), []);
  const sent = await patch(bookId, p.id, { status: 'gesendet', sent_on: '2026-03-02', freeze: true });
  assert.ok(sent.snapshot_id);
  assert.equal((await events(bookId, p.id))[0].snapshot_seq, sent.snapshot_seq, 'Fassung am Versand-Eintrag');
  const back = await patch(bookId, p.id, { status: 'geplant' });
  assert.deepEqual([back.snapshot_id, back.sent_on], [null, null]);
});

test('Nachfassen: Eintrag, neuer Termin, Zähler; Löschen nimmt ihn zurück', async () => {
  const { bookId } = await fixture();
  const s = await create(bookId, { sent_on: '2026-03-01', follow_up_on: '2026-05-01' });
  const r = await srv.api('POST', url(bookId, s.id), { kind: 'nachgefasst', on_date: '2026-05-02', note: ' Mail ', follow_up_on: '2026-06-02' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.submission.follow_up_on, '2026-06-02');
  assert.equal(r.json.submission.followed_up_n, 1);
  assert.equal(r.json.submission.status, 'gesendet');
  assert.equal(r.json.events[0].note, 'Mail');
  const d = await srv.api('DELETE', `${url(bookId, s.id)}/${r.json.events[0].id}`);
  assert.equal(d.status, 200);
  assert.equal(d.json.submission.followed_up_n, 0);
  assert.equal((await srv.api('DELETE', `${url(bookId, s.id)}/${r.json.events[0].id}`)).json.error_code, 'SUBMISSION_EVENT_NOT_FOUND');
});

test('Nachreichen friert den heutigen Text ein; Löschen des Eintrags stellt den alten Stand wieder her', async () => {
  const { bookId, page } = await fixture();
  const s = await create(bookId, { sent_on: '2026-03-01', freeze: true });
  await cs.savePage(page.id, { html: '<p>Es war einmal, überarbeitet.</p>' }, reqCtx());
  const r = await srv.api('POST', url(bookId, s.id), { kind: 'nachgereicht', on_date: '2026-05-02', freeze: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.notEqual(r.json.submission.snapshot_id, s.snapshot_id);
  assert.equal(r.json.events[0].snapshot_id, r.json.submission.snapshot_id);
  assert.equal(r.json.events[1].snapshot_id, s.snapshot_id, 'der erste Versand behält seinen Text');
  const d = await srv.api('DELETE', `${url(bookId, s.id)}/${r.json.events[0].id}`);
  assert.equal(d.json.submission.snapshot_id, s.snapshot_id);
});

test('Verlauf: Rechte und Ablehnungen', async () => {
  const { bookId } = await fixture();
  const s = await create(bookId, { sent_on: '2026-03-01' });
  assert.equal((await srv.api('GET', url(bookId, s.id), null, { as: VIEWER })).status, 200);
  assert.equal((await srv.api('POST', url(bookId, s.id), { kind: 'notiz', note: 'x' }, { as: VIEWER })).status, 403);
  const bad = async (body, field, code = 'INVALID_VALUE', id = s.id) => {
    const r = await srv.api('POST', url(bookId, id), body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual([r.json.error_code, r.json.params.field], [code, field]);
  };
  await bad({ kind: 'zusage' }, 'kind');
  await bad({ kind: 'notiz', note: '  ' }, 'note');
  await bad({ kind: 'nachgefasst', on_date: '2026-02-30' }, 'on_date');
  await bad({ kind: 'nachgefasst', on_date: '2026-02-01' }, 'on_date', 'SUBMISSION_DATE_ORDER');
  await bad({ kind: 'nachgefasst', on_date: '2026-04-01', follow_up_on: '2026-02-01' }, 'follow_up_on', 'SUBMISSION_DATE_ORDER');
  const plan = await create(bookId, { status: 'geplant' });
  await bad({ kind: 'nachgefasst' }, 'kind', 'INVALID_VALUE', plan.id);
  // Eine Einreichung aus einem anderen Buch ist über dieses nicht erreichbar.
  const other = await fixture();
  assert.equal((await srv.api('GET', url(other.bookId, s.id))).status, 404);
});

test('Link, E-Mail und Einsendeschluss: gespeichert und geprüft', async () => {
  const { bookId } = await fixture();
  const s = await create(bookId, { status: 'geplant', url: 'https://example.org/x', email: 'an@example.org', deadline_on: '2026-09-30' });
  assert.deepEqual([s.url, s.email, s.deadline_on], ['https://example.org/x', 'an@example.org', '2026-09-30']);
  for (const [field, value] of [['url', 'javascript:alert(1)'], ['email', 'kein at'], ['deadline_on', '2026-02-30']]) {
    const r = await srv.api('PATCH', `/submissions/${bookId}/${s.id}`, { [field]: value });
    assert.equal(r.status, 400, field);
    assert.equal(r.json.params.field, field);
  }
});

test('nachgetragenes Antwortdatum erreicht den Verlauf und die Antwortzeit', async () => {
  const { bookId } = await fixture();
  const s = await create(bookId, { status: 'gesendet', sent_on: '2026-01-01' });
  await patch(bookId, s.id, { status: 'absage' });
  const row = await patch(bookId, s.id, { response_on: '2026-01-20' });
  assert.deepEqual(await steps(bookId, s.id), ['2026-01-01 gesendet', '2026-01-20 absage']);
  assert.equal(row.first_response_on, '2026-01-20');
});

test('zu langer Link wird abgelehnt statt gekürzt; bis zur Formular-Grenze passt er', async () => {
  const { bookId } = await fixture();
  const long = (n) => 'https://example.org/?q='.padEnd(n, 'x');
  const s = await create(bookId, { status: 'geplant', url: long(2000) });
  assert.equal(s.url, long(2000));
  for (const [field, value] of [['url', long(2001)], ['email', `${'a'.repeat(200)}@example.org`]]) {
    const r = await srv.api('PATCH', `/submissions/${bookId}/${s.id}`, { [field]: value });
    assert.equal(r.status, 400, field);
    assert.equal(r.json.params.field, field);
  }
});

test('Antwort am selben Tag zurückgenommen = Versehen: kein Eintrag, kein Antwortdatum; später bleibt sie stehen', async () => {
  const { bookId } = await fixture();
  const today = require('../../lib/local-date').localIsoDate();
  for (const back of ['gesendet', 'geplant']) {
    const s = await create(bookId, { status: 'gesendet', sent_on: '2026-01-01' });
    await patch(bookId, s.id, { status: 'zusage', response_on: today });
    // Das Formular schickt das alte Antwortdatum mit, der Schnellwechsel nicht.
    const row = await patch(bookId, s.id, back === 'gesendet' ? { status: back, response_on: today } : { status: back });
    assert.equal(row.response_on, null, back);
    assert.equal((await events(bookId, s.id)).some(e => e.kind === 'zusage'), false, back);
  }

  const s = await create(bookId, { status: 'gesendet', sent_on: '2026-01-01' });
  await patch(bookId, s.id, { status: 'zusage', response_on: today });
  await patch(bookId, s.id, { status: 'gesendet' });
  const real = await patch(bookId, s.id, { status: 'absage', response_on: '2026-03-01' });
  assert.equal(real.first_response_on, '2026-03-01');

  // «Mehr angefordert» von früher, nach der Nachreichung wieder «gesendet»: ein echter Schritt.
  const t = await create(bookId, { status: 'gesendet', sent_on: '2026-01-01' });
  await patch(bookId, t.id, { status: 'angefordert', response_on: '2026-02-01' });
  db.prepare("UPDATE book_submission_events SET created_at = '2026-02-01T10:00:00.000Z' WHERE submission_id = ? AND kind = 'angefordert'").run(t.id);
  const kept = await patch(bookId, t.id, { status: 'gesendet' });
  assert.equal(kept.response_on, '2026-02-01');
  assert.deepEqual(await steps(bookId, t.id), ['2026-01-01 gesendet', '2026-02-01 angefordert']);
});
