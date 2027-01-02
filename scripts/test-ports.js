'use strict';
// Freie Test-Ports fuer gleichzeitige Laeufe mehrerer Sitzungen — niemand waehlt
// `SMOKE_SHARD` oder `E2E_PORT` von Hand.
//
// Eine Nummer n = ein SMOKE_SHARD = zwei Ports (8766 + 2n Chromium, +1 Firefox)
// samt eigener Wegwerf-DB (playwright.app.config.js). Der Fixture-Server und der
// Boot-Smoke nehmen ebenfalls eine Nummer und nutzen deren ersten Port.
//
// Vergeben wird ueber eine Datei je Nummer (exklusiv angelegt, Inhalt = PID), nicht
// nur ueber «Port gerade frei?»: zwischen Wahl und Serverstart vergehen Sekunden,
// in denen eine zweite Sitzung denselben freien Port saehe. Die Nummer gehoert
// dem Prozess bis zu seinem Ende; die Datei eines toten Prozesses zaehlt als frei.
// Synchron, weil Playwright-Configs synchron geladen werden.
//
// Fester Pfad unter /tmp statt $TMPDIR: Sitzungen koennen verschiedene haben.

const fs = require('node:fs');
const path = require('node:path');
const { alive } = require('./tree-snapshot');

const DIR = '/tmp/schreibwerkstatt-test-ports';
// Ueber den festen Bereichen von CI/test:ci (bis ~40) und von Hand gewaehlten Nummern.
const FIRST = 200;
const COUNT = 400;

const portOf = (shard) => 8766 + shard * 2;

/** Ports mit lauschendem Socket; leer, wo es /proc nicht gibt (macOS). */
function listening() {
  const out = new Set();
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text = '';
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n').slice(1)) {
      const [, local, , state] = line.trim().split(/\s+/);
      if (state === '0A') out.add(parseInt(local.split(':').pop(), 16));
    }
  }
  return out;
}

const readPid = (file) => { try { return Number(fs.readFileSync(file, 'utf8')); } catch { return 0; } };

function take(file) {
  const tmp = `${file}.${process.pid}`;
  // Erst schreiben, dann verlinken: die Datei ist nie ohne PID sichtbar.
  fs.writeFileSync(tmp, String(process.pid));
  try {
    try { fs.linkSync(tmp, file); return true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const pid = readPid(file);
    if (!pid || alive(pid)) return false;
    // Leiche wegraeumen; hat eine andere Sitzung sie eben ersetzt, zurueckgeben.
    const dead = `${tmp}.tot`;
    try { fs.renameSync(file, dead); } catch { return false; }
    if (readPid(dead) !== pid) { try { fs.linkSync(dead, file); } catch { /* schon neu vergeben */ } fs.rmSync(dead, { force: true }); return false; }
    fs.rmSync(dead, { force: true });
    try { fs.linkSync(tmp, file); return true; } catch { return false; }
  } finally { fs.rmSync(tmp, { force: true }); }
}

const held = new Set();
function release() {
  for (const f of held) if (readPid(f) === process.pid) fs.rmSync(f, { force: true });
  held.clear();
}

/** Reserviert `count` aufeinanderfolgende Nummern bis zum Prozessende, liefert die erste. */
function claimShards(count = 1, { dir = DIR } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const busy = listening();
  // Start je Prozess woanders: eine eben frei gewordene Nummer wird nicht sofort
  // wieder benutzt, ihr test-results-Ordner bleibt so fuer die Diagnose stehen.
  const offset = (process.pid * 7) % COUNT;
  for (let i = 0; i < COUNT; i++) {
    const first = FIRST + ((offset + i) % COUNT);
    if (first + count > FIRST + COUNT) continue;
    const got = [];
    for (let n = first; n < first + count; n++) {
      if (busy.has(portOf(n)) || busy.has(portOf(n) + 1)) break;
      const file = path.join(dir, String(n));
      if (!take(file)) break;
      got.push(file);
    }
    if (got.length === count) {
      if (!held.size) process.once('exit', release);
      got.forEach((f) => held.add(f));
      return first;
    }
    got.forEach((f) => fs.rmSync(f, { force: true }));
  }
  throw new Error(`keine ${count} freien Test-Ports (SMOKE_SHARD ${FIRST}–${FIRST + COUNT - 1}, Vergabe in ${dir})`);
}

module.exports = { claimShards, portOf, release };
