'use strict';
// Welche Browser-Specs `npm run test:release` lokal faehrt (scripts/test-ci.js
// --release). Die volle Chromium-Suite faehrt CI nach dem Push des Release-Commits.

const { execFileSync } = require('node:child_process');
const { ROOT, MODULES, listModuleFiles, fingerprint, readStamp } = require('./stable-modules');
const { affectedTests } = require('./affected-tests');

// Oeffnet jede Karte: findet, was die Betroffenheit per Import nicht sieht.
const ALWAYS = ['tests/e2e-app/smoke.spec.js'];

/** Reine Auswahl: betroffene Specs + jede Spec der geaenderten stabilisierten Module. */
function releasePlan({ affected, changedModules, testsOf }) {
  const all = new Set([...ALWAYS, ...affected, ...changedModules.flatMap(testsOf)]);
  const pick = (dir) => [...all].filter((f) => f.startsWith(dir)).sort();
  return { harness: pick('tests/e2e/'), app: pick('tests/e2e-app/'), modules: [...changedModules] };
}

const lines = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

/** Plan fuer den Arbeitsbaum gegen den letzten Release-Tag. */
function currentReleasePlan() {
  const tag = lines('describe', '--tags', '--abbrev=0', '--match', 'v*')[0];
  const changed = [...lines('diff', '--name-only', '--diff-filter=d', tag), ...lines('ls-files', '--others', '--exclude-standard')];
  const changedModules = Object.keys(MODULES).filter((n) => readStamp(n)?.fingerprint !== fingerprint(n));
  return { tag, ...releasePlan({ affected: affectedTests(changed).browser, changedModules, testsOf: (n) => listModuleFiles(n).tests }) };
}

module.exports = { releasePlan, currentReleasePlan };
