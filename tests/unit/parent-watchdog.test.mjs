// Orphan-Watchdog (lib/parent-watchdog.js): stirbt der Prozess, der einen
// Test-/Dev-Server gestartet hat, per SIGKILL (z.B. OOM-Killer) oder ohne
// Cleanup, bekommt der Server kein Signal — er bliebe mit Port und DB-Handle
// für Tage liegen (beobachtet mit Smoke-Servern von 10 h und älter).
// Der Watchdog erkennt das an geändertem process.ppid (Reparenting an PID 1 /
// Subreaper) bzw. einem toten SW_PARENT_PID und beendet den Server sofort.
// Produktion unter systemd (INVOCATION_ID, PPID 1) und Opt-out bleiben aus.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { makeTmpDir } = require('./_helpers/tmp-dir.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WATCHDOG_MODULE = path.join(ROOT, 'lib', 'parent-watchdog.js');

function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of ['INVOCATION_ID', 'SW_PARENT_WATCHDOG', 'SW_PARENT_PID', 'NODE_ENV', 'LOCAL_DEV_MODE']) {
    delete env[k];
  }
  return { ...env, ...extra };
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  // Linux: ein noch nicht geerbtes Zombie-Kind ist bereits tot.
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    if (/\)\s+Z\s/.test(stat)) return false;
  } catch { /* nicht Linux oder schon weg */ }
  return true;
}

async function waitFor(pred, ms = 5000, step = 50) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (pred()) return true;
    await new Promise(r => setTimeout(r, step));
  }
  return pred();
}

function get(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 1000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
  });
}

// ── Reine Logik (ohne Prozesse) ───────────────────────────────────────────

test('shouldWatch: Produktion (systemd / PID 1 / NODE_ENV=production) bleibt aus', async () => {
  const { shouldWatch } = require(WATCHDOG_MODULE);
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true' }, 1), false, 'PPID 1 (systemd/init)');
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true', INVOCATION_ID: 'abc' }, 1234), false, 'systemd INVOCATION_ID');
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true', NODE_ENV: 'production' }, 1234), false, 'NODE_ENV=production');
  assert.equal(shouldWatch({ NODE_ENV: 'production', SW_PARENT_PID: '123' }, 1234), false, 'SW_PARENT_PID allein reicht in production nicht');
  assert.equal(shouldWatch({ NODE_ENV: 'production', SW_PARENT_WATCHDOG: '1' }, 1234), true, 'expliziter Opt-in erlaubt');
});

test('shouldWatch: Dev-/Test-Modus und Opt-in laufen, Opt-out gewinnt', async () => {
  const { shouldWatch } = require(WATCHDOG_MODULE);
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true' }, 1234), true);
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'TRUE' }, 1234), true);
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'false' }, 1234), false);
  assert.equal(shouldWatch({ SW_PARENT_WATCHDOG: '1' }, 1234), true);
  assert.equal(shouldWatch({ SW_PARENT_PID: '4321' }, 1234), true);
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true', SW_PARENT_WATCHDOG: '0' }, 1234), false, 'Opt-out 0');
  assert.equal(shouldWatch({ LOCAL_DEV_MODE: 'true', SW_PARENT_WATCHDOG: 'false' }, 1234), false, 'Opt-out false');
});

test('startParentWatchdog: unverändertes Umfeld löst nicht aus; Reparenting beendet sofort und genau einmal', () => {
  const { startParentWatchdog } = require(WATCHDOG_MODULE);
  let ppid = 5000;
  const calls = [];
  const fakeServer = {
    closeAllConnections: () => calls.push('closeAllConnections'),
    close: () => calls.push('close'),
  };
  const fakeDb = { close: () => calls.push('db.close') };
  const exit = (code) => calls.push(`exit:${code}`);
  const stop = startParentWatchdog({
    server: fakeServer, db: fakeDb, exit,
    env: { LOCAL_DEV_MODE: 'true' },
    getPpid: () => ppid,
    intervalMs: 30,
  });
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        assert.deepEqual(calls, [], 'laufender Elternteil darf nicht beendet werden');
        ppid = 1; // reparented
      } catch (e) { reject(e); return; }
      setTimeout(() => {
        try {
          assert.ok(calls.includes('exit:0'), `exit(0) erwartet, calls=${JSON.stringify(calls)}`);
          assert.ok(calls.includes('db.close'), 'DB wird geschlossen');
          assert.equal(calls.filter(c => c.startsWith('exit:')).length, 1, 'genau ein exit');
          stop();
          resolve();
        } catch (e) { reject(e); }
      }, 120);
    }, 100);
  });
});

test('startParentWatchdog: Timer ist unref (hält Prozess nicht am Leben) und stop() deaktiviert', async () => {
  const { startParentWatchdog } = require(WATCHDOG_MODULE);
  let exits = 0;
  const stop = startParentWatchdog({
    exit: () => { exits += 1; },
    env: { SW_PARENT_WATCHDOG: '1' },
    getPpid: () => process.ppid,
    intervalMs: 20,
  });
  assert.equal(typeof stop, 'function');
  stop();
  await new Promise(r => setTimeout(r, 80));
  assert.equal(exits, 0);
});

// ── Echte Prozess-Tests: SIGKILL am Elternprozess (OOM-Killer-Simulation) ──

function startTree(extraEnv = {}, { useSh = false } = {}) {
  const dir = makeTmpDir('parent-watchdog-');
  fs.writeFileSync(path.join(dir, 'child.cjs'), `
    const http = require('http');
    const fs = require('fs');
    const path = require('path');
    const server = http.createServer((_req, res) => { res.writeHead(200); res.end('ok'); });
    server.listen(0, '127.0.0.1', () => {
      let wd = 'not-installed';
      try {
        require(process.env.WATCHDOG_MODULE).startParentWatchdog({
          server, intervalMs: Number(process.env.TEST_WATCHDOG_INTERVAL_MS) || 120,
        });
        wd = 'installed';
      } catch (e) {
        wd = 'error: ' + e.message;
      }
      fs.writeFileSync(path.join(process.env.STATE_DIR, 'ready.json'), JSON.stringify({
        pid: process.pid, port: server.address().port, ppid: process.ppid, wd,
      }));
    });
  `);
  fs.writeFileSync(path.join(dir, 'middle.cjs'), `
    const { spawn } = require('child_process');
    const fs = require('fs');
    const path = require('path');
    const dir = process.env.STATE_DIR;
    const out = fs.openSync(path.join(dir, 'child.log'), 'a');
    const env = { ...process.env };
    env.SW_PARENT_PID = String(process.pid);
    const cmd = process.env.TEST_USE_SH === '1' ? '/bin/sh' : process.execPath;
    const args = process.env.TEST_USE_SH === '1'
      ? ['-c', process.execPath + ' "' + path.join(dir, 'child.cjs') + '"']
      : [path.join(dir, 'child.cjs')];
    const c = spawn(cmd, args, { env, stdio: ['ignore', out, out] });
    fs.writeFileSync(path.join(dir, 'middle.json'), JSON.stringify({ middlePid: process.pid, directChildPid: c.pid }));
    setInterval(() => {}, 1000);
  `);

  const mlog = fs.openSync(path.join(dir, 'middle.log'), 'a');
  const middle = spawn(process.execPath, [path.join(dir, 'middle.cjs')], {
    env: cleanEnv({ STATE_DIR: dir, WATCHDOG_MODULE, TEST_USE_SH: useSh ? '1' : '0', ...extraEnv }),
    stdio: ['ignore', mlog, mlog],
  });
  return { dir, middle };
}

async function readJsonWhenExists(file, ms = 6000) {
  const ok = await waitFor(() => fs.existsSync(file) && fs.statSync(file).size > 0, ms);
  if (!ok) {
    const dir = path.dirname(file);
    const log = ['middle.log', 'child.log']
      .filter(n => fs.existsSync(path.join(dir, n)))
      .map(n => fs.readFileSync(path.join(dir, n), 'utf8'))
      .join(' | ');
    assert.fail(`Datei nicht erschienen: ${file}; files=${fs.readdirSync(dir).join(',')}; log=${log}`);
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function killQuiet(pid, signal = 'SIGKILL') {
  if (!pid) return;
  try { process.kill(pid, signal); } catch { /* schon weg */ }
}

test('SIGKILL am Starter (OOM-Simulation): direkt gestarteter Test-Server beendet sich selbst und gibt Port frei', async (t) => {
  const { dir, middle } = startTree({ LOCAL_DEV_MODE: 'true' });
  let childPid;
  t.after(() => {
    killQuiet(middle.pid);
    killQuiet(childPid);
  });
  const ready = await readJsonWhenExists(path.join(dir, 'ready.json'));
  childPid = ready.pid;
  const { middlePid } = await readJsonWhenExists(path.join(dir, 'middle.json'));
  assert.equal(ready.ppid, middlePid, 'direkter Elternteil ist der Starter');

  killQuiet(middlePid, 'SIGKILL'); // hart: keine Exit-Hooks, kein SIGTERM an Kind
  assert.ok(await waitFor(() => !isAlive(childPid), 6000), `Server lief als Waise weiter (wd=${ready.wd})`);
  assert.equal(ready.wd, 'installed', `Watchdog muss aktiv sein: ${ready.wd}`);
  await assert.rejects(get(ready.port), undefined, 'Port ist nach dem Ende wieder frei');
});

function currentPpid(pid) {
  return Number(fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ')[3]);
}

test('SIGKILL am Starter mit überlebender sh-Hülle: SW_PARENT_PID fängt Waise trotz unverändertem PPID', async (t) => {
  const { dir, middle } = startTree({
    LOCAL_DEV_MODE: 'false', SW_PARENT_WATCHDOG: '1', TEST_WATCHDOG_INTERVAL_MS: '600',
  }, { useSh: true });
  let nodePid;
  let shPid;
  t.after(() => {
    killQuiet(middle.pid);
    killQuiet(nodePid);
    killQuiet(shPid);
  });
  const ready = await readJsonWhenExists(path.join(dir, 'ready.json'));
  const { middlePid, directChildPid } = await readJsonWhenExists(path.join(dir, 'middle.json'));
  nodePid = ready.pid;
  shPid = directChildPid;
  assert.equal(ready.ppid, shPid, 'sh liegt zwischen Starter und node');

  killQuiet(middlePid, 'SIGKILL');
  // Kontrollzeitpunkt vor dem ersten Watchdog-Tick: sh bekommt kein Signal und lebt
  // weiter, node ist also noch nicht einmal reparented (PPID bleibt shPid).
  await new Promise(r => setTimeout(r, 200));
  assert.ok(isAlive(shPid), 'sh-Hülle lebt nach SIGKILL an ihrem Elternprozess weiter');
  assert.ok(isAlive(nodePid), 'vor dem Watchdog-Intervall darf node noch laufen');
  assert.equal(currentPpid(nodePid), shPid, 'PPID von node hat sich durch sh-Hülle nicht geändert');

  assert.ok(await waitFor(() => !isAlive(nodePid), 6000), `node-Server hinter überlebender sh blieb als Waise liegen (wd=${ready.wd})`);
  assert.equal(ready.wd, 'installed', `Watchdog muss aktiv sein: ${ready.wd}`);
});

test('Produktions-Sicherheit: mit INVOCATION_ID überlebt der Server den Tod seines Starters', async (t) => {
  const { dir, middle } = startTree({ LOCAL_DEV_MODE: 'true', INVOCATION_ID: 'systemd-unit-id' });
  let childPid;
  t.after(() => {
    killQuiet(middle.pid);
    killQuiet(childPid);
  });
  const ready = await readJsonWhenExists(path.join(dir, 'ready.json'));
  childPid = ready.pid;
  const { middlePid } = await readJsonWhenExists(path.join(dir, 'middle.json'));

  killQuiet(middlePid, 'SIGKILL');
  assert.ok(await waitFor(() => {
    try { return Number(JSON.parse(fs.readFileSync(`/proc/${childPid}/stat`, 'utf8').split(' ')[3])) !== middlePid; }
    catch { return false; }
  }, 3000), 'Kind wurde nicht reparented — Testaufbau ungültig');
  await new Promise(r => setTimeout(r, 600));
  assert.ok(isAlive(childPid), 'Server unter systemd darf nicht vom Watchdog beendet werden');
  assert.equal(await get(ready.port), 200, 'HTTP-Server antwortet weiter');
});
