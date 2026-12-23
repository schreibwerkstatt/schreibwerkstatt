// Unit-Test fuer public/js/cards/editor-spellcheck/retry.js: welche Fehler
// wiederholt werden und mit welchem Abstand.

import test from 'node:test';
import assert from 'node:assert/strict';

const { isRetryable, createRetry } = await import('../../public/js/cards/editor-spellcheck/retry.js');

test('isRetryable: Netz, 5xx, 408, 429 ja; uebrige 4xx nein', () => {
  assert.equal(isRetryable(new TypeError('Failed to fetch')), true);
  assert.equal(isRetryable(new Error('lt_http_502')), true);
  assert.equal(isRetryable(new Error('lt_http_408')), true);
  assert.equal(isRetryable(new Error('lt_http_429')), true);
  assert.equal(isRetryable(new Error('lt_http_401')), false);
  assert.equal(isRetryable(new Error('lt_http_400')), false);
});

test('createRetry: wachsender Abstand, reset beginnt von vorn, cancel stoppt', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const r = createRetry(() => { runs++; }, [10, 50]);
  const err = new Error('lt_http_502');
  r.schedule(err);
  t.mock.timers.tick(10);
  assert.equal(runs, 1);
  r.schedule(err);
  t.mock.timers.tick(10);
  assert.equal(runs, 1, 'zweiter Versuch erst nach 50 ms');
  t.mock.timers.tick(40);
  assert.equal(runs, 2);
  r.schedule(err);
  t.mock.timers.tick(50);
  assert.equal(runs, 3, 'bleibt beim laengsten Abstand');
  r.reset();
  r.schedule(err);
  r.cancel();
  t.mock.timers.tick(100);
  assert.equal(runs, 3);
  r.schedule(new Error('lt_http_400'));
  t.mock.timers.tick(100);
  assert.equal(runs, 3, '400 wird nicht wiederholt');
});
