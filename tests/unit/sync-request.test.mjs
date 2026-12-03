// HTTP-Kern der Blog-Syncs (lib/sync/request.js): Wartezeit nach 429.
// `Retry-After` darf Sekunden ODER ein HTTP-Datum sein (RFC 9110 §10.2.3).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { _retryAfterMs } = require('../../lib/sync/request.js');

const res = (value) => ({ headers: { get: (k) => (k === 'Retry-After' ? value : null) } });

test('Retry-After in Sekunden', () => {
  assert.equal(_retryAfterMs(res('3'), 0), 3000);
});

test('Retry-After als HTTP-Datum', () => {
  const at = new Date(Date.now() + 5000).toUTCString();
  const ms = _retryAfterMs(res(at), 0);
  assert.ok(ms > 3000 && ms <= 5000, `erwartet ~5 s, bekommen ${ms}`);
});

test('Retry-After-Datum in der Vergangenheit → eigener Backoff', () => {
  const at = new Date(Date.now() - 5000).toUTCString();
  assert.equal(_retryAfterMs(res(at), 0), 500);
});

test('Retry-After gedeckelt auf 30 s', () => {
  assert.equal(_retryAfterMs(res('600'), 0), 30_000);
  const at = new Date(Date.now() + 600_000).toUTCString();
  assert.equal(_retryAfterMs(res(at), 0), 30_000);
});
