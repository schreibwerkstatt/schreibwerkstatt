'use strict';
// Testzeit der App-Specs sichtbar machen: Playwright-Reporter (Default-Export) und
// Auswertung. scripts/pw-groups.js haengt den Reporter an jede Gruppe, wenn der
// Lauf eine Obergrenze mitgibt (scripts/test-ci.js, volle Suite), und schreibt danach
// Summe und teuerste Dateien. Ueber der Obergrenze nur eine Warnung: die Zeit
// schwankt mit der Last der Maschine und darf keinen Deploy aufhalten.
//
// Gezaehlt wird die Summe ueber alle Shards samt Wiederholungen, nicht die Wanduhr.

const fs = require('node:fs');
const path = require('node:path');

const APP = 'tests/e2e-app/';

class TimeReporter {
  constructor() { this.byFile = {}; }

  printsToStdio() { return false; }

  onTestEnd(test, result) {
    const file = path.relative(process.cwd(), test.location.file).split(path.sep).join('/');
    const e = (this.byFile[file] ??= { ms: 0, runs: 0 });
    e.ms += result.duration;
    e.runs += 1;
  }

  onEnd() {
    const dir = process.env.PW_TIMES_DIR;
    if (dir) fs.writeFileSync(path.join(dir, `${process.pid}.json`), JSON.stringify(this.byFile));
  }
}

/** Summiert die Dateien aller Gruppen; `files` absteigend nach Zeit, nur App-Specs. */
function collectTimes(dir) {
  const sum = new Map();
  for (const f of fs.readdirSync(dir)) {
    for (const [file, { ms, runs }] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))) {
      if (!file.startsWith(APP)) continue;
      const e = sum.get(file) || { file, ms: 0, runs: 0 };
      e.ms += ms;
      e.runs += runs;
      sum.set(file, e);
    }
  }
  const files = [...sum.values()].sort((a, b) => b.ms - a.ms);
  return { files, totalMs: files.reduce((n, e) => n + e.ms, 0), runs: files.reduce((n, e) => n + e.runs, 0) };
}

/** Bericht als Zeilen; `gh` = GitHub-Annotation fuer die Warnung. */
function timeReport({ files, totalMs, runs }, budgetMin, { gh = false, top = 10 } = {}) {
  if (!files.length) return [];
  const min = (ms) => (ms / 60000).toFixed(1);
  const lines = [`Testzeit App-Specs: ${min(totalMs)} min in ${runs} Tests (Obergrenze ${budgetMin} min), teuerste Dateien:`,
    ...files.slice(0, top).map((e) => `  ${(e.ms / 1000).toFixed(0).padStart(4)} s  ${String(e.runs).padStart(3)} Tests  ${path.posix.basename(e.file)}`)];
  if (totalMs > budgetMin * 60000) {
    lines.push(`${gh ? '::warning::' : 'WARNUNG: '}App-Specs brauchen ${min(totalMs)} min Testzeit, Obergrenze ${budgetMin} min — docs/testing.md, «Eine App je Spec-Datei»`);
  }
  return lines;
}

module.exports = TimeReporter;
Object.assign(module.exports, { collectTimes, timeReport });
