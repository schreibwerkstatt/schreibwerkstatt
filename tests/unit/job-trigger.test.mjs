// Job-Herkunft für die Nutzungs-Events (lib/job-trigger.js, docs/usage-events.md
// «Job-Herkunft»): abgeleitet aus dem ALS-Kontext, in dem createJob läuft.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { runWithContext } = require('../../lib/log-context');
const { jobTrigger, triggerFromHeader, runAsAutoJob } = require('../../lib/job-trigger');

test('jobTrigger: Request = user, Cron = cron, Job-Worker = chain, ohne Kontext = auto', () => {
  assert.equal(runWithContext({ job: 'http' }, () => jobTrigger()), 'user');
  assert.equal(runWithContext({ job: 'cron' }, () => jobTrigger()), 'cron');
  assert.equal(runWithContext({ job: 'komplett-analyse' }, () => jobTrigger()), 'chain');
  assert.equal(jobTrigger(), 'auto');
});

test('Header X-Job-Trigger: auto markiert einen Request als Automatik, sonst nichts', () => {
  const req = (v) => ({ get: (h) => (h === 'x-job-trigger' ? v : undefined) });
  assert.deepEqual(triggerFromHeader(req('auto')), { jobTrigger: 'auto' });
  assert.deepEqual(triggerFromHeader(req('user')), {});
  assert.deepEqual(triggerFromHeader(req(undefined)), {});
  assert.equal(runWithContext({ job: 'http', ...triggerFromHeader(req('auto')) }, () => jobTrigger()), 'auto');
});

test('runAsAutoJob: Automatik aus einem Request heraus zählt nicht als Klick, Kontext bleibt sonst gleich', () => {
  runWithContext({ job: 'http', user: 'a@b.c' }, () => {
    runAsAutoJob(() => {
      assert.equal(jobTrigger(), 'auto');
    });
    assert.equal(jobTrigger(), 'user');
  });
});
