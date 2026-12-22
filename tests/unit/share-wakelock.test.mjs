// Wake-Lock der Share-Leseansicht (public/js/share-reader/wakelock.js): ein
// Sichtbar-Werden, während die erste Anforderung noch läuft, darf keinen
// zweiten Lock anfordern (der erste bliebe sonst ohne Referenz hängen).

import test from 'node:test';
import assert from 'node:assert/strict';

function env() {
  const listeners = {};
  let resolveReq = null;
  const requests = [];
  globalThis.document = {
    hidden: false,
    addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      wakeLock: {
        request: () => {
          requests.push(1);
          return new Promise((res) => { resolveReq = () => res({ addEventListener() {} }); });
        },
      },
    },
  });
  return { listeners, requests, resolve: () => resolveReq?.() };
}

test('Sichtbar-Werden während laufender Anforderung fordert nicht doppelt an', async () => {
  const e = env();
  const { setupWakeLock } = await import('../../public/js/share-reader/wakelock.js');
  setupWakeLock();
  for (const fn of e.listeners.visibilitychange) fn();
  for (const fn of e.listeners.visibilitychange) fn();
  assert.equal(e.requests.length, 1);
  e.resolve();
  await new Promise(r => setTimeout(r, 0));
  for (const fn of e.listeners.visibilitychange) fn();
  assert.equal(e.requests.length, 1, 'gehaltener Lock wird nicht neu angefordert');
});
