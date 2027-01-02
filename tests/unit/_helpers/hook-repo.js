'use strict';
// Stop-Hook in ein Wegwerf-Repo kopieren: der Hook leitet seinen Checkout aus dem
// eigenen Ort ab, darum laeuft hier der echte Code gegen Attrappen der Suiten.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const SCRIPTS = path.resolve(__dirname, '../../../scripts');

function installHooks(root) {
  fs.cpSync(path.join(SCRIPTS, 'hooks'), path.join(root, 'scripts/hooks'), { recursive: true });
  for (const f of ['tree-snapshot.js', 'pw-slot.js', 'affected-tests.js']) fs.copyFileSync(path.join(SCRIPTS, f), path.join(root, 'scripts', f));
}

/** Umgebung fuer den Hook: Kopien neben das Repo, kein Testkontext fuer verschachteltes `node --test`. */
function hookEnv(root) {
  const env = { ...process.env, SNAPSHOT_DIR: path.join(path.dirname(root), 'snap') };
  delete env.NODE_TEST_CONTEXT;
  delete env.SNAPSHOT_OF;
  return env;
}

/** Startet den Stop-Hook, liefert seine JSON-Antwort oder null (still). */
function runStopHook(root, payload = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/hooks/stop-run-unit-tests.js')], { cwd: root, env: hookEnv(root) });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => (code === 0 ? resolve(out ? JSON.parse(out) : null) : reject(new Error(err || `Exit ${code}`))));
    child.stdin.end(JSON.stringify(payload));
  });
}

module.exports = { installHooks, hookEnv, runStopHook };
