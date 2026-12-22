'use strict';
// HubSpot-Client: Rate-Limit je Token, abbrechbares Warten, Wartezeit nach 429.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  _acquireToken, _resetRateLimitForTests, RATE_LIMIT_PER_WINDOW, RATE_LIMIT_WINDOW_MS,
  createHubspotClient,
} = require('../../lib/hubspot-client');
const { _retryAfterMs } = require('../../lib/sync/request');

test('Token-Bucket je Token: ein ausgeschoepftes Portal bremst ein anderes nicht', async () => {
  _resetRateLimitForTests();
  for (let i = 0; i < RATE_LIMIT_PER_WINDOW; i++) await _acquireToken('pat-a');
  const t0 = Date.now();
  await _acquireToken('pat-b');
  assert.ok(Date.now() - t0 < 50, 'zweites Token wartet nicht auf das Fenster des ersten');
});

test('Warten auf das naechste Fenster bricht beim Job-Abbruch sofort ab', async () => {
  _resetRateLimitForTests();
  for (let i = 0; i < RATE_LIMIT_PER_WINDOW; i++) await _acquireToken('pat-c');
  const ac = new AbortController();
  const t0 = Date.now();
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(_acquireToken('pat-c', ac.signal), (e) => e.name === 'AbortError');
  assert.ok(Date.now() - t0 < 1000);
});

test('429 ohne Retry-After: HubSpot wartet ein ganzes Fenster, mit Retry-After die Vorgabe', () => {
  const res = (h) => ({ headers: new Headers(h) });
  assert.equal(_retryAfterMs(res({}), 0, RATE_LIMIT_WINDOW_MS), RATE_LIMIT_WINDOW_MS);
  assert.equal(_retryAfterMs(res({ 'Retry-After': '2' }), 0, RATE_LIMIT_WINDOW_MS), 2000);
  // Ohne Vorgabe bleibt der eigene Backoff (WordPress).
  assert.equal(_retryAfterMs(res({}), 0), 500);
});

test('Client gibt Fenster-Wartezeit an den Retry-Kern', async () => {
  _resetRateLimitForTests();
  let calls = 0;
  const waits = [];
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...a) => { if (ms >= 1000) waits.push(ms); return realSetTimeout(fn, 0, ...a); };
  try {
    const client = createHubspotClient({
      token: 'pat-d',
      fetch: async () => (++calls === 1
        ? new Response('', { status: 429 })
        : new Response('{"portalId":1}', { status: 200, headers: { 'content-type': 'application/json' } })),
    });
    assert.deepEqual(await client.me(), { portalId: 1 });
  } finally { global.setTimeout = realSetTimeout; }
  assert.equal(calls, 2);
  // Neben den Zeitdeckeln der Requests (30 s) genau eine Pause von einem Fenster.
  assert.deepEqual(waits.filter(ms => ms !== 30_000), [RATE_LIMIT_WINDOW_MS]);
});

test('Bucket-Schluessel ist ein Hash, nie das Klartext-Token; lange unbenutzte fallen weg', async () => {
  const { _bucketKeysForTests, BUCKET_IDLE_MS } = require('../../lib/hubspot-client');
  _resetRateLimitForTests();
  await _acquireToken('pat-geheim-123');
  const keys = _bucketKeysForTests();
  assert.equal(keys.length, 1);
  assert.ok(!keys.some(k => k.includes('pat-geheim')), 'Klartext-Token als Schluessel');
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + BUCKET_IDLE_MS + 1000;
    await _acquireToken('pat-anderes');
  } finally { Date.now = realNow; }
  assert.equal(_bucketKeysForTests().length, 1, 'ungenutzter Bucket aufgeraeumt');
});
