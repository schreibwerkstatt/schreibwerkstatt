'use strict';
// Integration: weggeklickte Feature-Tipps (Alpine.store('hints')) in
// app_users.onboarding_state.hints über PATCH /me/onboarding { dismissHint }.
// Pro User, idempotent, Key-Format geprüft, bestehende Onboarding-Felder bleiben.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');
const { seedBook } = require('./_helpers/db-seed');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const A = 'hints-a@test.dev';
const B = 'hints-b@test.dev';

let ctx; let srv;

test.before(async () => {
  ctx = bootstrap();
  const appUsers = require('../../db/app-users');
  for (const email of [A, B]) if (!appUsers.getUser(email)) appUsers.createUser({ email });
  srv = await startApp({ user: A, mount: (app) => {
    app.use('/me', require('../../routes/usersettings'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const call = (method, body, user = A) => srv.api(method, '/me/onboarding', body, { as: user });

test('ohne weggeklickte Tipps: leere Liste', async () => {
  const r = await call('GET');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.state.hints, []);
});

test('Tipp wegklicken: persistiert, idempotent, andere Felder bleiben', async () => {
  await call('PATCH', { welcomeDismissed: true });
  let r = await call('PATCH', { dismissHint: 'ideenBoard.erledigtCheck' });
  assert.equal(r.status, 200);
  r = await call('PATCH', { dismissHint: 'overview.bookChat.42' });
  r = await call('PATCH', { dismissHint: 'ideenBoard.erledigtCheck' });
  const g = await call('GET');
  assert.deepEqual(g.json.state.hints, ['overview.bookChat.42', 'ideenBoard.erledigtCheck']);
  assert.equal(g.json.state.welcomeDismissed, true);
});

test('Tipps sind pro User', async () => {
  const r = await call('GET', null, B);
  assert.deepEqual(r.json.state.hints, []);
});

test('ungültiger Key → 400, nichts gespeichert', async () => {
  for (const bad of ['', 'mit leerzeichen', 42, 'x'.repeat(200), '<script>']) {
    const r = await call('PATCH', { dismissHint: bad }, B);
    assert.equal(r.status, 400, String(bad));
  }
  const g = await call('GET', null, B);
  assert.deepEqual(g.json.state.hints, []);
});

// Etappe «Ersten Abschnitt lektorieren»: erledigt, sobald der User einen
// Lektorat-Lauf abgeschlossen hat (Zeile in page_checks mit seiner E-Mail) —
// Lauf eines anderen Users zählt nicht, Figuren/Schauplätze (Komplettanalyse)
// ebenso wenig.
test('Schritt lektorat folgt page_checks des Users, nicht fremden Läufen', async () => {
  const { db } = require('../../db/connection');
  let r = await call('GET', null, B);
  assert.equal(r.json.steps.lektorat, false);
  assert.equal('analysis' in r.json.steps, false);
  const now = new Date().toISOString();
  const { bookId, pageId } = seedBook({ id: 7101, name: 'Onboarding-Buch', user: null, owner: A,
    page: true, pageName: 'Abschnitt 1', now });
  db.prepare(`INSERT INTO page_checks (page_id, book_id, checked_at, error_count, errors_json, user_email)
              VALUES (?, ?, ?, 0, '[]', ?)`).run(pageId, bookId, now, A);
  r = await call('GET', null, B);
  assert.equal(r.json.steps.lektorat, false, 'Lauf eines anderen Users zählt nicht');
  r = await call('GET', null, A);
  assert.equal(r.json.steps.lektorat, true);
});

test('used: geöffnete Karten und Bücher mit eigenem Gespräch; leere Sitzungen zählen nicht', async () => {
  const { db } = require('../../db/connection');
  const { insertBookSession } = require('../../db/chat-sessions');
  const book = 991; const other = 992;
  seedBook({ id: book, user: A });
  seedBook({ id: other, user: A });
  assert.deepEqual((await call('GET')).json.used, { cards: [], chats: {} });

  db.prepare('INSERT INTO user_feature_usage (user_email, feature_key, last_used, use_count) VALUES (?, ?, ?, 1)').run(A, 'ideenBoard', Date.now());
  const sid = insertBookSession({ bookId: book, kind: 'ideen', userEmail: A });
  insertBookSession({ bookId: other, kind: 'ideen', userEmail: A }); // ohne Nachricht
  db.prepare("INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', 'x', ?)").run(sid, new Date().toISOString());

  assert.deepEqual((await call('GET')).json.used, { cards: ['ideenBoard'], chats: { ideen: [book] } });
  assert.deepEqual((await call('GET', null, B)).json.used, { cards: [], chats: {} }, 'pro User');
});
