// scripts/audit-deps.js: neue Lücken melden, begründete Ausnahmen bis zu ihrem
// Ablaufdatum durchlassen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { evaluate } = require('../../scripts/audit-deps.js');
const allowFile = require('../../scripts/audit-deps.allow.json');

const adv = (id, severity = 'high') => ({ name: 'p', severity, title: 't', url: `https://github.com/advisories/${id}` });
const report = { vulnerabilities: {
  a: { via: [adv('GHSA-1'), adv('GHSA-2'), adv('GHSA-low', 'low')] },
  b: { via: ['a', adv('GHSA-1')] },
} };

test('meldet je Advisory einmal, «low» nicht', () => {
  assert.deepEqual(evaluate(report, [], '2026-12-26').fresh.map((f) => f.id), ['GHSA-1', 'GHSA-2']);
});

test('Ausnahme gilt bis zum Ablauf, unbenutzte werden genannt', () => {
  const allow = [{ id: 'GHSA-1', until: '2027-01-01' }, { id: 'GHSA-weg', until: '2027-01-01' }];
  const now = evaluate(report, allow, '2027-01-01');
  assert.deepEqual(now.fresh.map((f) => f.id), ['GHSA-2']);
  assert.deepEqual(now.unused.map((u) => u.id), ['GHSA-weg']);
  assert.deepEqual(evaluate(report, allow, '2027-01-02').fresh.map((f) => f.id), ['GHSA-1', 'GHSA-2']);
});

test('jede Ausnahme hat ID, Paket, Begründung und Ablaufdatum', () => {
  for (const a of allowFile) {
    assert.match(a.id, /^GHSA-/);
    assert.ok(a.package && a.reason?.length > 20, a.id);
    assert.match(a.until, /^\d{4}-\d{2}-\d{2}$/);
  }
});
