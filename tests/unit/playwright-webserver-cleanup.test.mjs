// Playwright-webServer-Konfiguration darf keine Prozessleichen hinterlassen:
// - `exec` ersetzt die /bin/sh-Hülle durch den Serverprozess selbst (keine
//   Shell dazwischen, die den SIGKILL des Runners überlebt und Reparenting verbirgt).
// - SW_PARENT_WATCHDOG / SW_PARENT_PID aktivieren den Orphan-Watchdog in server.js.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function loadConfig(rel) {
  const script = `const c = require(${JSON.stringify(rel)});`
    + ' process.stdout.write(JSON.stringify((Array.isArray(c.webServer) ? c.webServer : [c.webServer]).map(w => w.command)));';
  const env = { ...process.env, SMOKE_ENGINES: 'chromium,firefox' };
  delete env.DB_PATH;
  const r = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('playwright.app.config.js: webServer-Kommandos nutzen exec und Orphan-Watchdog', () => {
  const commands = loadConfig('./playwright.app.config.js');
  assert.equal(commands.length, 2, 'Chromium- und Firefox-Server');
  for (const cmd of commands) {
    assert.match(cmd, /&&\s*exec\s+env\s/, `kein exec vor dem Server: ${cmd}`);
    assert.match(cmd, /node server\.js$/, `node server.js muss der letzte Befehl sein: ${cmd}`);
    assert.match(cmd, /SW_PARENT_WATCHDOG=1/, `Watchdog nicht gesetzt: ${cmd}`);
    assert.match(cmd, /SW_PARENT_PID=\d+/, `SW_PARENT_PID nicht gesetzt: ${cmd}`);
  }
});

test('playwright.config.js: Fixture-webServer nutzt exec und Orphan-Watchdog', () => {
  const commands = loadConfig('./playwright.config.js');
  assert.equal(commands.length, 1);
  assert.match(commands[0], /\bexec\b/);
  assert.match(commands[0], /SW_PARENT_WATCHDOG=1/);
});
