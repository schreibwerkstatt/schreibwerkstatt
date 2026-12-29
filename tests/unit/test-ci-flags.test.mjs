// Lokaler Release-Lauf (scripts/test-ci.js --release, scripts/release-plan.js) und
// Warten auf CI (scripts/ci-wait.js): gestempelt wird ein stabilisiertes Modul nur,
// wenn Unit, Integration und alle seine Specs liefen; getaggt nur nach gruenem Test-Job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseFlags } = require('../../scripts/test-ci.js');
const { releasePlan, currentReleasePlan } = require('../../scripts/release-plan.js');
const { listModuleFiles } = require('../../scripts/stable-modules.js');
const { verdict } = require('../../scripts/ci-wait.js');

test('Stempel nur mit den Gates', () => {
  assert.deepEqual(parseFlags(['--release']), { playwrightOnly: false, release: true, stamp: true });
  assert.equal(parseFlags(['--release', '--playwright-only']).stamp, false);
  assert.equal(parseFlags([]).stamp, false);
});

test('Release-Plan: geaendertes Modul bringt alle seine Specs, der Rundgang laeuft immer', () => {
  const plan = releasePlan({
    affected: ['tests/e2e/a.spec.js', 'tests/e2e-app/b.spec.js'],
    changedModules: ['focus'],
    testsOf: () => ['tests/unit/x.test.mjs', 'tests/e2e/focus.spec.js', 'tests/e2e-app/b.spec.js', 'tests/e2e-app/focus-app.spec.js'],
  });
  assert.deepEqual(plan.harness, ['tests/e2e/a.spec.js', 'tests/e2e/focus.spec.js']);
  assert.deepEqual(plan.app, ['tests/e2e-app/b.spec.js', 'tests/e2e-app/focus-app.spec.js', 'tests/e2e-app/smoke.spec.js']);
  assert.deepEqual(plan.modules, ['focus']);
  assert.deepEqual(releasePlan({ affected: [], changedModules: [], testsOf: () => [] }),
    { harness: [], app: ['tests/e2e-app/smoke.spec.js'], modules: [] });
});

test('Release-Plan am echten Baum: gestempelt wird nur, was der Plan ganz enthaelt', (t) => {
  let plan;
  try { plan = currentReleasePlan(); } catch { t.skip('kein Tag im Checkout (CI: fetch-depth 1)'); return; }
  const run = new Set([...plan.harness, ...plan.app]);
  for (const m of plan.modules) {
    for (const f of listModuleFiles(m).tests.filter((x) => x.startsWith('tests/e2e'))) assert.ok(run.has(f), `${m}: ${f} fehlt`);
  }
});

test('CI-Stand: nur ein gruener Test-Job ist gruen, die offene Deploy-Freigabe zaehlt nicht', () => {
  const job = (status, conclusion) => [{ name: 'Tests (Checks, Unit, …)', status, conclusion }];
  const open = { status: 'waiting' };
  assert.equal(verdict(open, job('completed', 'success')), 'gruen');
  assert.equal(verdict(open, job('completed', 'failure')), 'rot');
  assert.equal(verdict(open, job('completed', 'timed_out')), 'rot');
  assert.equal(verdict(open, job('completed', 'cancelled')), 'unklar');
  assert.equal(verdict(open, job('in_progress', '')), null);
  assert.equal(verdict({ status: 'queued' }, []), null);
  assert.equal(verdict({ status: 'completed' }, []), 'unklar', 'verdraengter Lauf');
});
