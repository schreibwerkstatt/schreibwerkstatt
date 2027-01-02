'use strict';
// Welche Browser-Specs `npm run test:release` lokal faehrt (scripts/test-ci.js
// --release). Die volle Chromium-Suite faehrt CI nach dem Push des Release-Commits.

const { execFileSync } = require('node:child_process');
const { ROOT, MODULES, listModuleFiles, fingerprint, readStamp } = require('./stable-modules');

// Oeffnet jede Karte. Bewusst keine Auswahl «betroffener» Specs per Import: sie nahm
// 50 bis 160 Specs, und in 6 von 9 roten CI-Laeufen (30.12.2026–01.01.2027) fehlten die
// roten darin. Was eine Aenderung an Partial oder CSS trifft, zeigt nur die volle Suite.
const ALWAYS = ['tests/e2e-app/smoke.spec.js'];

/** Reine Auswahl: geaenderte App-Specs + jede Spec der geaenderten stabilisierten Module.
 *  Das Fixture-Harness faehrt test-ci.js immer ganz (gut 2 min, neben Firefox). */
function releasePlan({ changed, changedModules, testsOf }) {
  const all = new Set([...ALWAYS, ...changed, ...changedModules.flatMap(testsOf)]);
  const app = [...all].filter((f) => /^tests\/e2e-app\/[^/]+\.spec\.js$/.test(f)).sort();
  return { app, modules: [...changedModules] };
}

const lines = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

/** Plan fuer den Arbeitsbaum gegen den letzten Release-Tag. */
function currentReleasePlan() {
  const tag = lines('describe', '--tags', '--abbrev=0', '--match', 'v*')[0];
  const changed = [...lines('diff', '--name-only', '--diff-filter=d', tag), ...lines('ls-files', '--others', '--exclude-standard')];
  const changedModules = Object.keys(MODULES).filter((n) => readStamp(n)?.fingerprint !== fingerprint(n));
  return { tag, ...releasePlan({ changed, changedModules, testsOf: (n) => listModuleFiles(n).tests }) };
}

module.exports = { releasePlan, currentReleasePlan };
