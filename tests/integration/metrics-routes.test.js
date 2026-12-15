'use strict';
// Integration: /metrics + /metrics.json über HTTP (routes/metrics.js) und das
// Ausstellen eines Tokens mit Scope `metrics:users` (routes/admin-api-tokens.js).
//  - Ohne Bearer 401 BEARER_REQUIRED, nie Redirect.
//  - Pro-User-Kennzahlen nur mit `metrics:users`, in beiden Formaten.
//  - include_users beim Ausstellen setzt den Scope und schreibt `usage-viewed` ins Audit.

const test = require('node:test');
const assert = require('node:assert/strict');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ADMIN = 'admin@test.dev';
// Pro-User-Kennzahlen zählen nur Nicht-Admins (db/metrics-queries.js) — der
// Admin stellt den Token aus, der Writer liefert die Pro-User-Werte.
const WRITER = 'writer@test.dev';

let ctx; let db; let srv; let apiTokens;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  apiTokens = require('../../db/api-tokens');
  const NOW = new Date().toISOString();
  db.prepare(`INSERT INTO app_users (email, display_name, status, global_role, created_at)
              VALUES (?, 'Admin', 'active', 'admin', ?)`).run(ADMIN, NOW);
  db.prepare(`INSERT INTO app_users (email, display_name, status, global_role, created_at)
              VALUES (?, 'Writer', 'active', 'user', ?)`).run(WRITER, NOW);

  // Ohne Session-Benutzer: /metrics authentifiziert nur über den Bearer.
  srv = await startApp({ mount: (app) => {
    app.use(require('../../routes/metrics'));
    app.use('/admin/api-tokens', require('../../routes/admin-api-tokens'));
  } });
});
test.after(async () => { await srv?.close(); ctx.cleanup(); });

const get = (path, token) =>
  srv.api('GET', path, null, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

test('Ohne Bearer: 401 BEARER_REQUIRED auf beiden Endpunkten', async () => {
  for (const p of ['/metrics', '/metrics.json', '/metrics/history.json']) {
    const res = await get(p);
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate') || '', /^Bearer/);
    assert.equal(res.json.error_code, 'BEARER_REQUIRED');
  }
});

test('metrics:read: Summen ja, Pro-User-Werte nein', async () => {
  const { plain_token } = apiTokens.createApiToken({ adminEmail: ADMIN, displayName: 'HA' });
  const { text } = await get('/metrics', plain_token);
  assert.match(text, /^sw_books 0$/m);
  assert.doesNotMatch(text, /sw_user_/);
  const res = await get('/metrics.json', plain_token);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = res.json;
  assert.equal(j.schema, 1);
  assert.equal(j.includes_users, false);
  assert.ok(!j.metrics.some(m => m.per_user));
  const h = await get('/metrics/history.json', plain_token);
  assert.equal(h.status, 200);
  assert.equal(h.headers.get('cache-control'), 'no-store');
  assert.deepEqual(h.json.series, []);
});

test('include_users: Scope gesetzt, Audit geschrieben, Pro-User-Werte geliefert', async () => {
  const res = await srv.api('POST', '/admin/api-tokens',
    { display_name: 'HA voll', include_users: true }, { as: ADMIN });
  assert.equal(res.status, 201);
  const created = res.json;
  assert.equal(created.scopes, 'metrics:read,metrics:users');
  const audit = db.prepare(`SELECT meta_json FROM user_sessions_audit
                             WHERE user_email = ? AND event = 'usage-viewed'`).get(ADMIN);
  assert.ok(audit, 'Audit-Eintrag fehlt');
  assert.deepEqual(JSON.parse(audit.meta_json), { kind: 'metrics-users-token', tokenId: created.id, name: 'HA voll' });

  const j = (await get('/metrics.json', created.plain_token)).json;
  assert.equal(j.includes_users, true);
  const seen = j.metrics.find(m => m.name === 'sw_user_writing_seconds_today');
  assert.ok(seen?.samples.some(s => s.labels.user === WRITER));
  assert.ok(!seen?.samples.some(s => s.labels.user === ADMIN), 'Admin darf keine Pro-User-Werte liefern');
  const { text } = await get('/metrics', created.plain_token);
  assert.match(text, /^sw_user_books\{user="writer@test.dev"/m);
  assert.doesNotMatch(text, /user="admin@test.dev"/);
});
