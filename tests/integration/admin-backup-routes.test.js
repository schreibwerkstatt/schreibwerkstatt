'use strict';
// Integration: Admin-Backup über HTTP (routes/admin-backup.js + lib/db-backup.js).
//  - Restore-Upload merkt vor (/info meldet die Vormerkung samt Grösse),
//    DELETE /pending verwirft sie wieder, /restart ohne Vormerkung → 409.
//  - Ungültiger Upload hinterlässt keine Vormerkung.
//  - Download zweistufig: POST /snapshot liefert ein Einmal-Token, GET
//    /download?token= streamt gzip, ein zweites Abholen → 410; fremder Admin
//    bekommt den Snapshot nicht.
//  - /info trägt eine Boot-ID (Neustart-Erkennung der Karte).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const zlib = require('zlib');

const { bootstrap } = require('./_helpers/setup');
const { startApp } = require('./_helpers/http');

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
const ADMIN = 'admin@test.dev';
const ADMIN2 = 'admin2@test.dev';

let ctx; let db; let dbBackup; let srv;

test.before(async () => {
  ctx = bootstrap();
  db = require('../../db/schema').db;
  dbBackup = require('../../lib/db-backup');
  const NOW = new Date().toISOString();
  const ins = db.prepare(`INSERT INTO app_users (email, display_name, status, global_role, created_at)
                          VALUES (?, 'Admin', 'active', 'admin', ?)`);
  ins.run(ADMIN, NOW);
  ins.run(ADMIN2, NOW);

  srv = await startApp({ user: ADMIN, sessionExtra: { role: 'admin' }, mount: (app) => {
    app.use('/admin/backup', require('../../routes/admin-backup'));
  } });
});
test.after(async () => {
  try { dbBackup.discardPendingRestore(); } catch { /* ignore */ }
  await srv?.close();
  ctx.cleanup();
});

const OCTET = { headers: { 'Content-Type': 'application/octet-stream' } };

const info = async () => (await srv.api('GET', '/admin/backup/info')).json;

test('/info meldet Boot-ID und keine Vormerkung', async () => {
  const i = await info();
  assert.equal(typeof i.bootId, 'string');
  assert.ok(i.bootId.length > 0);
  assert.equal(i.hasPending, false);
  assert.equal(i.pending, null);
});

test('Upload merkt vor, DELETE /pending verwirft die Vormerkung', async () => {
  const snap = await dbBackup.createSnapshotFile();
  let raw;
  try { raw = fs.readFileSync(snap); } finally { fs.rmSync(snap, { force: true }); }
  const res = await srv.api('POST', '/admin/backup/restore', zlib.gzipSync(raw), OCTET);
  assert.equal(res.status, 200);
  const staged = res.json;
  assert.equal(staged.ok, true);
  assert.equal(staged.bytes, raw.length);

  let i = await info();
  assert.equal(i.hasPending, true);
  assert.equal(i.pending.bytes, raw.length);
  assert.ok(!Number.isNaN(Date.parse(i.pending.stagedAt)));

  const del = await srv.api('DELETE', '/admin/backup/pending');
  assert.equal(del.status, 200);
  assert.deepEqual(del.json, { ok: true, discarded: true });

  i = await info();
  assert.equal(i.hasPending, false);
  assert.equal(dbBackup.hasPendingRestore(), false);

  // Zweites Verwerfen ist harmlos, meldet aber, dass nichts mehr lag.
  const again = (await srv.api('DELETE', '/admin/backup/pending')).json;
  assert.equal(again.discarded, false);

  // Ohne Vormerkung startet nichts neu.
  const restart = await srv.api('POST', '/admin/backup/restart');
  assert.equal(restart.status, 409);
  assert.equal(restart.json.error_code, 'NO_PENDING_RESTORE');
});

test('Ungültiger Upload hinterlässt keine Vormerkung', async () => {
  const res = await srv.api('POST', '/admin/backup/restore', Buffer.from('kein sqlite, nur text'), OCTET);
  assert.equal(res.status, 400);
  assert.equal(res.json.error_code, 'NOT_SQLITE');
  assert.equal((await info()).hasPending, false);
});

test('Download zweistufig: Token einmal gültig, nur für denselben Admin', async () => {
  const prep = await srv.api('POST', '/admin/backup/snapshot');
  assert.equal(prep.status, 200);
  const { token, bytes } = prep.json;
  assert.equal(typeof token, 'string');
  assert.ok(bytes > 0);

  const foreign = await srv.api('GET', `/admin/backup/download?token=${encodeURIComponent(token)}`, null, { as: ADMIN2 });
  assert.equal(foreign.status, 410);

  const dl = await srv.api('GET', `/admin/backup/download?token=${encodeURIComponent(token)}`);
  assert.equal(dl.status, 200);
  assert.equal(dl.headers.get('content-type'), 'application/gzip');
  const body = zlib.gunzipSync(dl.buf);
  assert.equal(body.toString('latin1', 0, 15), 'SQLite format 3');

  const second = await srv.api('GET', `/admin/backup/download?token=${encodeURIComponent(token)}`);
  assert.equal(second.status, 410);
  assert.equal(second.json.error_code, 'SNAPSHOT_EXPIRED');
});

test('Ohne Admin-Session kein Zugriff', async () => {
  const res = await srv.api('DELETE', '/admin/backup/pending', null, { as: null });
  assert.equal(res.status, 401);
});
