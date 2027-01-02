#!/usr/bin/env node
'use strict';
// Faehrt einen Befehl auf einer Kopie des Arbeitsbaums statt auf dem lebenden:
//   node scripts/in-snapshot.js <befehl> [argumente …]
// Vorspann der npm-Testbefehle (package.json). Waehrend der Lauf die Kopie liest,
// duerfen alle Sitzungen weiterschreiben; DBs, Buendel und Zwischenstaende liegen
// je Lauf in der eigenen Kopie. Aufbau der Kopie: tree-snapshot.js.
//
// Ohne Kopie (direkt im Checkout): in CI, innerhalb einer Kopie und mit SNAPSHOT=0.
//
// Nach Rot kommt test-results/ zurueck in den Checkout; die relativen Pfade aus der
// Playwright-Ausgabe stimmen dort. Die Kopie selbst faellt immer weg, mit
// SNAPSHOT_KEEP=1 bleibt sie liegen, bis der naechste Lauf aufraeumt.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { DAY, makeSnapshot, snapBase, sweep } = require('./tree-snapshot');

const ROOT = path.resolve(__dirname, '..');
const RESULT_DAYS = 3;

/** test-results/ der Kopie in den Checkout uebernehmen, Altes dort wegraeumen. */
function bringResults(dir) {
  const from = path.join(dir, 'test-results');
  const to = path.join(ROOT, 'test-results');
  if (!fs.existsSync(from)) return;
  fs.cpSync(from, to, { recursive: true });
  for (const n of fs.readdirSync(to)) {
    const abs = path.join(to, n);
    if (/^(app-s|e2e-)\d+$/.test(n) && fs.statSync(abs).mtimeMs < Date.now() - RESULT_DAYS * DAY) {
      fs.rmSync(abs, { recursive: true, force: true });
    }
  }
}

function run(cmd, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
    for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
    child.on('error', (e) => { console.error(`[snapshot] ${cmd}: ${e.message}`); resolve(127); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function main([cmd, ...args]) {
  if (!cmd) { console.error('Aufruf: node scripts/in-snapshot.js <befehl> [argumente]'); process.exit(2); }
  if (process.env.CI || process.env.SNAPSHOT === '0' || process.env.SNAPSHOT_OF) {
    process.exit(await run(cmd, args, process.cwd(), {}));
  }
  sweep(ROOT);
  const dir = path.join(snapBase(ROOT), `run-${process.pid}`);
  const t0 = Date.now();
  makeSnapshot(ROOT, dir);
  console.log(`[snapshot] Stand ${new Date().toTimeString().slice(0, 8)} eingefroren (${Date.now() - t0} ms) — spaetere Aenderungen sieht dieser Lauf nicht.`);
  const code = await run(cmd, args, dir, { SNAPSHOT_OF: ROOT, INIT_CWD: dir, PWD: dir });
  if (code !== 0) bringResults(dir);
  if (process.env.SNAPSHOT_KEEP) console.log(`[snapshot] Kopie bleibt: ${dir}`);
  else fs.rmSync(dir, { recursive: true, force: true });
  process.exit(code);
}

if (require.main === module) main(process.argv.slice(2));
