#!/usr/bin/env node
'use strict';
// Verteilt die App-Specs nach gemessener Zeit auf die Shards (scripts/test-ci.js,
// volle Suite). Playwrights eigenes `--shard` teilt nach Testzahl; die Tests dauern
// aber 0,2 bis 60 s, und der langsamste Shard bestimmt, wie lange CI laeuft.
//
// Zeiten: scripts/app-spec-times.json (Sekunden je Spec-Datei). Auffrischen aus einem
// gruenen CI-Lauf, wenn die Shards in dessen Zusammenfassung auseinanderlaufen:
//   node scripts/app-spec-times.js <run-id>
// Eingecheckt statt je Lauf gemessen: gleicher Commit = gleicher Zuschnitt, ein Fehler,
// der an der Vorgaenger-Spec haengt, bleibt damit nachstellbar. Eine Spec ohne Eintrag
// zaehlt mit dem Median; eine veraltete Zeit macht den Lauf nur laenger, nie rot.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, 'app-spec-times.json');
const readTimes = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));

/** `n` Listen mit moeglichst gleicher Summe: laengste Datei zuerst, je in die kuerzeste Liste. */
function balance(files, times, n) {
  const known = Object.values(times).sort((a, b) => a - b);
  const median = known[Math.floor(known.length / 2)] || 1;
  const items = files.map((file) => ({ file, s: times[file] ?? median }))
    .sort((a, b) => b.s - a.s || (a.file < b.file ? -1 : 1));
  const bins = Array.from({ length: n }, () => ({ s: 0, files: [] }));
  for (const it of items) {
    const bin = bins.reduce((min, b) => (b.s < min.s ? b : min));
    bin.s += it.s;
    bin.files.push(it.file);
  }
  return bins;
}

/** Teilt die Shards so auf die zwei Saetze auf, dass der laengste am kuerzesten ist. */
function planShards({ buendel, einzel }, shards, times = readTimes()) {
  let best = null;
  for (let k = 1; k < shards; k++) {
    const plan = { buendel: balance(buendel, times, shards - k), einzel: balance(einzel, times, k) };
    plan.max = Math.max(...plan.buendel.concat(plan.einzel).map((b) => b.s));
    if (!best || plan.max < best.max) best = plan;
  }
  return best;
}

/** Sekunden je App-Spec aus einem CI-Log (list-Reporter); in beiden Saetzen gelaufene gemittelt. */
function parseLog(log) {
  const sum = new Map();
  let group = 0;
  for (const raw of log.split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    if (/Running \d+ tests? using/.test(line)) group += 1;
    const m = /\[chromium\] › (?:tests\/e2e-app\/)([\w.-]+\.spec\.js):\d+:\d+ › .*?(\(retry #\d+\) )?\(([\d.]+)(ms|s|m)\)\s*$/.exec(line);
    if (!m || m[2]) continue;
    const e = sum.get(m[1]) || { s: 0, groups: new Set() };
    e.s += Number(m[3]) * { ms: 0.001, s: 1, m: 60 }[m[4]];
    e.groups.add(group);
    sum.set(m[1], e);
  }
  return Object.fromEntries([...sum].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([file, { s, groups }]) => [file, Math.max(0.1, Math.round((s / groups.size) * 10) / 10)]));
}

function main(run) {
  if (!/^\d+$/.test(run || '')) {
    console.error('Aufruf: node scripts/app-spec-times.js <run-id>   (gh run list)');
    process.exit(2);
  }
  const log = execFileSync('gh', ['run', 'view', run, '--log'], { encoding: 'utf8', maxBuffer: 1 << 29 });
  const times = parseLog(log);
  const { all } = require('./app-spec-sets').appSpecSets();
  const hit = all.filter((f) => times[f] != null).length;
  // Ein abgebrochener Lauf traegt nur einen Teil der Specs: dann lieber die alten Zeiten.
  if (hit < all.length * 0.9) {
    console.error(`Lauf ${run} enthaelt nur ${hit} von ${all.length} App-Specs, Zeiten unveraendert`);
    process.exit(1);
  }
  fs.writeFileSync(FILE, `${JSON.stringify(times, null, 1)}\n`);
  console.log(`${Object.keys(times).length} Specs → ${path.relative(process.cwd(), FILE)}`);
}

if (require.main === module) main(process.argv[2]);

module.exports = { balance, planShards, parseLog, readTimes };
