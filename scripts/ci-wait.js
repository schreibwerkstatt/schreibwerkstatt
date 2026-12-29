#!/usr/bin/env node
'use strict';
// `npm run ci:wait -- <commit>`: wartet auf den Test-Job des CI-Laufs zu diesem
// Commit. /release taggt erst danach (.claude/commands/release.md).
//
// Gewartet wird auf den JOB, nicht auf den Lauf: der Lauf bleibt offen, bis der
// User den Deploy freigibt, und das kann Stunden dauern.
//
// Exit 0 = gruen, 1 = rot, 2 = unklar (kein Lauf, abgebrochen, Zeitlimit, gh-Fehler).
// Unklar ist kein Gruen.

const { execFileSync } = require('node:child_process');

const JOB = /^Tests \(/;
const POLL_MS = 20_000;
// Warteschlange des Runners + CPU-Budget (bis 25 min) + Testlauf.
const LIMIT_MS = 90 * 60_000;

/** Stand des Test-Jobs aus den Jobs eines Laufs: 'gruen' | 'rot' | 'unklar' | null (laeuft noch). */
function verdict(run, jobs) {
  const job = jobs.find((j) => JOB.test(j.name));
  if (job?.status === 'completed') {
    if (job.conclusion === 'success') return 'gruen';
    return job.conclusion === 'cancelled' || job.conclusion === 'skipped' ? 'unklar' : 'rot';
  }
  // Ein wartender Lauf, den ein neuerer Push verdraengt hat, endet ohne Job.
  return run.status === 'completed' ? 'unklar' : null;
}

const gh = (...args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main(ref) {
  const sha = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  const t0 = Date.now();
  const min = () => Math.round((Date.now() - t0) / 60_000);
  let shown = '';
  let lastError = '';
  while (Date.now() - t0 < LIMIT_MS) {
    try {
      const [run] = gh('run', 'list', '--commit', sha, '--event', 'push', '--limit', '1', '--json', 'databaseId,status,url');
      const state = run ? run.status : 'noch kein Lauf';
      if (state !== shown) { console.log(`[ci-wait] ${sha.slice(0, 8)}: ${state}${run ? ` ${run.url}` : ''}`); shown = state; }
      const v = run && verdict(run, gh('run', 'view', String(run.databaseId), '--json', 'jobs').jobs);
      if (v) {
        console.log(`[ci-wait] Test-Job ${v} nach ${min()} min.`);
        return { gruen: 0, rot: 1, unklar: 2 }[v];
      }
      lastError = '';
    } catch (e) {
      // Netz-Aussetzer: weiter pollen, das Zeitlimit begrenzt.
      const msg = String(e.stderr || e.message).trim().split('\n')[0];
      if (msg !== lastError) { console.error(`[ci-wait] gh: ${msg}`); lastError = msg; }
    }
    await sleep(POLL_MS);
  }
  console.error(`[ci-wait] kein Ergebnis nach ${min()} min.`);
  return 2;
}

module.exports = { verdict };

if (require.main === module) {
  main(process.argv[2] || 'HEAD').then((c) => process.exit(c), (e) => { console.error(`[ci-wait] ${e.message}`); process.exit(2); });
}
