// Migrations-Lock (db/migrations.js#_withMigrationLock): ein Lock, den ein
// abgestuerzter Prozess hinterlassen hat, darf den naechsten Boot nicht
// blockieren. Der Lock traegt die PID; gehoert er einem toten Prozess, wird er
// uebernommen. Ein Lock eines lebenden Prozesses bleibt respektiert.
//
// Lauf: `node --test tests/unit/migration-lock.test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const dbFile = path.join(os.tmpdir(), `migration-lock-test-${process.pid}-${Date.now()}.db`);
process.env.DB_PATH = dbFile;
const { _withMigrationLock, _isStaleLock } = require('../../db/migrations');
const lockPath = `${dbFile}.migration-lock`;

function deadPid() {
  // PID eines Prozesses, der garantiert schon beendet ist.
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
  return Number(r.stdout.toString());
}

test('verwaister Lock (toter Prozess) wird uebernommen statt bis zum Timeout zu warten', () => {
  fs.writeFileSync(lockPath, JSON.stringify({ pid: deadPid(), startedAt: '2020-01-01T00:00:00Z' }));
  const t0 = Date.now();
  const out = _withMigrationLock(() => {
    const info = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    assert.equal(info.pid, process.pid, 'Lock traegt die eigene PID');
    return 'ok';
  });
  assert.equal(out, 'ok');
  assert.ok(Date.now() - t0 < 5000, 'darf nicht bis zum Timeout warten');
  assert.equal(fs.existsSync(lockPath), false, 'Lock nach dem Lauf entfernt');
});

test('Lock eines lebenden Prozesses gilt nicht als verwaist', () => {
  fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  try { assert.equal(_isStaleLock(lockPath), false); }
  finally { fs.unlinkSync(lockPath); }
});

test('frischer Lock ohne lesbaren Inhalt ist nicht verwaist, alter schon', () => {
  fs.writeFileSync(lockPath, '');
  try {
    assert.equal(_isStaleLock(lockPath), false);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lockPath, old, old);
    assert.equal(_isStaleLock(lockPath), '');
  } finally { try { fs.unlinkSync(lockPath); } catch {} }
});

test('Fehler in fn gibt den Lock trotzdem frei', () => {
  assert.throws(() => _withMigrationLock(() => { throw new Error('boom'); }), /boom/);
  assert.equal(fs.existsSync(lockPath), false);
});

// Frische DB, mehrere Prozesse gleichzeitig (CI: alle Unit-Worker teilen ein
// DB_PATH): nur einer darf das Squash-Schema anlegen. Die anderen warten am Lock
// und sehen danach eine fertige DB — kein «table … already exists».
test('parallele Prozesse auf frischer DB: Schema-Squash nur einmal, keiner bricht ab', async () => {
  const { spawn } = await import('child_process');
  const fresh = path.join(os.tmpdir(), `migration-race-${process.pid}-${Date.now()}.db`);
  const go = `${fresh}.go`;
  const migrations = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../db/migrations.js');
  // Startschranke: alle Kinder laden vorher Node + better-sqlite3 und warten auf
  // dieselbe Datei — so treffen sie die Frisch-Erkennung im selben Moment.
  const script = `
    const fs = require('fs');
    require('better-sqlite3');
    while (!fs.existsSync(${JSON.stringify(go)})) {}
    require(${JSON.stringify(migrations)});
  `;
  const N = 8;
  const ROUNDS = 4; // eine Runde trifft das Fenster nicht immer — vier ohne Fix praktisch immer
  const env = { ...process.env, DB_PATH: fresh };
  delete env.NODE_TEST_CONTEXT;
  const clean = () => { for (const s of ['', '-wal', '-shm', '-journal', '.go', '.migration-lock']) { try { fs.unlinkSync(fresh + s); } catch {} } };
  try {
    for (let round = 0; round < ROUNDS; round++) {
      clean();
      // Leere Datei schon im WAL-Modus: geprueft wird die Schema-Erkennung, nicht
      // das gleichzeitige Umschalten des Journal-Modus in db/connection.js.
      const Database = require('better-sqlite3');
      const pre = new Database(fresh); pre.pragma('journal_mode = WAL'); pre.close();
      const runs = Array.from({ length: N }, () => new Promise(resolve => {
        const c = spawn(process.execPath, ['-e', script], { env, stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        c.stderr.on('data', d => { err += d; });
        c.on('exit', code => resolve({ code, err }));
      }));
      await new Promise(r => setTimeout(r, 1200));
      fs.writeFileSync(go, '');
      const results = await Promise.all(runs);
      for (const r of results) {
        assert.equal(r.code, 0, `Runde ${round + 1}: ` + (r.err.split('\n').find(l => /Error/.test(l)) || r.err.slice(0, 400)));
      }
    }
  } finally {
    clean();
  }
});
