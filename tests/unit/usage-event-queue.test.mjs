// Offline-Puffer der Nutzungs-Events (public/js/usage-event.js,
// docs/usage-events.md#offline).
//
// DIE INVARIANTEN:
//   1. Ohne Verbindung (navigator.onLine false oder Netzfehler) geht ein Event
//      nicht verloren, sondern liegt pro Konto in localStorage — mit dem
//      Zeitpunkt, zu dem es entstand.
//   2. Nachgesendet wird in Reihenfolge, MIT `at`; ein Netzfehler hält den Rest
//      zurück, eine Server-Antwort (auch 4xx) räumt den Eintrag.
//   3. Der Puffer ist gedeckelt (ältestes fällt) und spielt nie unter einem
//      fremden Konto ab.
//   4. Online gesendete Events tragen kein `at` (Serverzeit gilt).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const setNavigator = (v) => Object.defineProperty(globalThis, 'navigator', { value: v, configurable: true, writable: true });

const mod = await import('../../public/js/usage-event.js');

function fakeFetch(handler) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    return handler(body, sent.length);
  };
  return sent;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('offline: Event landet mit Entstehungszeit im Puffer des Kontos, kein Request', async () => {
  store.clear();
  mod.setUsageEventOwner('a@x');
  setNavigator({ onLine: false });
  const sent = fakeFetch(() => ({ ok: true, status: 204 }));
  mod.trackUsageEvent('editor.open', { editor: 'notebook' }, 5);
  await tick();
  assert.equal(sent.length, 0);
  const q = mod.readUsageEventQueue('a@x');
  assert.equal(q.length, 1);
  assert.deepEqual([q[0].event, q[0].book_id, q[0].meta.editor], ['editor.open', 5, 'notebook']);
  assert.match(q[0].at, /^\d{4}-\d{2}-\d{2}T.*Z$/);
});

test('online mit Netzfehler: Event wird gepuffert; online gesendet ohne `at`', async () => {
  store.clear();
  mod.setUsageEventOwner('a@x');
  setNavigator({ onLine: true });
  let sent = fakeFetch(() => { throw new TypeError('Failed to fetch'); });
  mod.trackUsageEvent('tts.start', null, null);
  await tick();
  assert.equal(mod.readUsageEventQueue('a@x').length, 1);
  assert.equal(sent[0].at, undefined, 'Erstversuch ohne at');
  store.clear();
  sent = fakeFetch(() => ({ ok: true, status: 204 }));
  mod.trackUsageEvent('tts.start', null, null);
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].at, undefined);
  assert.equal(mod.readUsageEventQueue('a@x').length, 0);
});

test('Nachsenden: Reihenfolge, mit `at`, Netzfehler hält den Rest, 4xx räumt', async () => {
  store.clear();
  mod.setUsageEventOwner('a@x');
  setNavigator({ onLine: false });
  for (const ed of ['notebook', 'focus', 'book']) mod.trackUsageEvent('editor.open', { editor: ed }, 1);
  setNavigator({ onLine: true });
  // erster geht, zweiter 400 (verworfen), dritter Netzfehler (bleibt).
  const sent = fakeFetch((_b, n) => {
    if (n === 1) return { ok: true, status: 204 };
    if (n === 2) return { ok: false, status: 400 };
    throw new TypeError('Failed to fetch');
  });
  await mod.flushUsageEventQueue();
  assert.deepEqual(sent.map((b) => b.meta.editor), ['notebook', 'focus', 'book']);
  assert.ok(sent.every((b) => typeof b.at === 'string'));
  const rest = mod.readUsageEventQueue('a@x');
  assert.deepEqual(rest.map((r) => r.meta.editor), ['book']);
  fakeFetch(() => ({ ok: true, status: 204 }));
  await mod.flushUsageEventQueue();
  assert.equal(mod.readUsageEventQueue('a@x').length, 0);
});

test('Deckel: ältestes fällt', async () => {
  store.clear();
  mod.setUsageEventOwner('a@x');
  setNavigator({ onLine: false });
  for (let i = 0; i < mod.USAGE_QUEUE_MAX + 5; i++) mod.trackUsageEvent('revision.view', { steps: i }, null);
  const q = mod.readUsageEventQueue('a@x');
  assert.equal(q.length, mod.USAGE_QUEUE_MAX);
  assert.equal(q[0].meta.steps, 5);
});

test('fremdes Konto: Puffer bleibt liegen, wird nicht unter dem neuen Konto gesendet', async () => {
  store.clear();
  mod.setUsageEventOwner('a@x');
  setNavigator({ onLine: false });
  mod.trackUsageEvent('tts.start', null, null);
  mod.setUsageEventOwner('b@x');
  setNavigator({ onLine: true });
  const sent = fakeFetch(() => ({ ok: true, status: 204 }));
  await mod.flushUsageEventQueue();
  assert.equal(sent.length, 0);
  assert.equal(mod.readUsageEventQueue('a@x').length, 1);
});

test('vor der Anmeldung offline: Event wartet im Speicher und geht ins Konto, sobald es bekannt ist', async () => {
  store.clear();
  mod.setUsageEventOwner(null);
  setNavigator({ onLine: false });
  mod.trackUsageEvent('session.start', { surface: 'browser' }, null);
  assert.equal(mod.readUsageEventQueue('a@x').length, 0);
  mod.setUsageEventOwner('a@x');
  assert.deepEqual(mod.readUsageEventQueue('a@x').map((r) => r.event), ['session.start']);
});
