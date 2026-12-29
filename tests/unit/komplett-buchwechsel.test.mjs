// Komplett-/Delta-Lauf im Browser (public/js/app/app-komplett.js): eine Antwort gehört dem
// Buch, für das gefragt wurde. Wechselt der User vorher, gehört das Status-Panel schon dem
// neuen Buch (resetView in app-view/bookscope.js hat es geleert) und darf nichts mehr abbekommen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appKomplettMethods } from '../../public/js/app/app-komplett.js';

globalThis.window = globalThis.window || {};
globalThis.window.dispatchEvent = () => {};
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const LEER = { alleAktualisierenLoading: false, alleAktualisierenStatus: '', alleAktualisierenLastRun: null, alleAktualisierenLastRunAt: null };

function makeCtx() {
  const nav = { selectedBookId: 42 };
  globalThis.window.Alpine = { store: (name) => (name === 'nav' ? nav : undefined) };
  const c = {
    $store: { nav, jobs: { ...LEER }, shell: { uiLocale: 'de' } },
    komplettScope: {}, komplettRun: { deltaScope: {} }, selectedBookName: 'Buch',
    t: (k) => k, tRaw: (k) => k, polls: [],
    ...appKomplettMethods,
    komplettIsDeltaMode: () => false,
  };
  /** Was resetView beim Buchwechsel tut, soweit es hier zählt. */
  c.wechsle = () => { nav.selectedBookId = 7; Object.assign(c.$store.jobs, LEER); };
  return c;
}
/** fetch, das vor seiner Antwort (oder seinem Fehler) `vorher` ausführt. */
function mitFetch(vorher, antwort, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { vorher(); if (antwort instanceof Error) throw antwort; return { ok: true, status: 200, json: async () => antwort }; };
  return Promise.resolve(fn()).finally(() => { globalThis.fetch = orig; });
}
const zustand = (c) => Object.fromEntries(Object.keys(LEER).map(k => [k, c.$store.jobs[k]]));

test('letzter Lauf: die Antwort des alten Buchs erscheint nicht im neuen', async () => {
  const lastRun = '2026-01-01T00:00:00.000Z';
  const da = makeCtx();
  await mitFetch(() => {}, { lastRun }, () => da.loadLastKomplettRun(42));
  assert.ok(da.$store.jobs.alleAktualisierenLastRun, 'Gegenprobe: ohne Wechsel steht der letzte Lauf da');

  const weg = makeCtx();
  await mitFetch(() => weg.wechsle(), { lastRun }, () => weg.loadLastKomplettRun(42));
  assert.deepEqual(zustand(weg), LEER);
  // Auch ein Fehler zum alten Buch leert die Anzeige des neuen nicht.
  const fehler = makeCtx();
  await mitFetch(() => { fehler.wechsle(); fehler.$store.jobs.alleAktualisierenLastRun = 'neu'; }, new Error('Netz'), () => fehler.loadLastKomplettRun(42));
  assert.equal(fehler.$store.jobs.alleAktualisierenLastRun, 'neu');
});

test('Start: Buchwechsel vor der Antwort → weder Poller noch Fehlertext im neuen Buch', async () => {
  for (const [antwort, polls] of [[{ jobId: 'j1' }, 1], [new Error('Netz'), 0]]) {
    const da = makeCtx();
    da._startKomplettPoll = (...a) => da.polls.push(a);
    await mitFetch(() => {}, antwort, () => da.startKomplettRun());
    assert.equal(da.polls.length, polls, 'Gegenprobe ohne Wechsel');

    const weg = makeCtx();
    weg._startKomplettPoll = (...a) => weg.polls.push(a);
    await mitFetch(() => weg.wechsle(), antwort, () => weg.startKomplettRun());
    assert.equal(weg.polls.length, 0);
    assert.deepEqual(zustand(weg), LEER);
  }
});

test('Ende: Buchwechsel beim Nachladen des Katalogs → der Lauf des neuen Buchs läuft weiter', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // clearStatusAfter
  const c = makeCtx();
  let config;
  c._startPoll = (o) => { config = o; };
  c._reloadKatalog = async () => { c.wechsle(); Object.assign(c.$store.jobs, { alleAktualisierenLoading: true, alleAktualisierenStatus: 'läuft' }); };
  c._startKomplettPoll('j1', 42);
  await config.onDone({ result: {} });
  assert.deepEqual([c.$store.jobs.alleAktualisierenLoading, c.$store.jobs.alleAktualisierenStatus], [true, 'läuft']);

  const da = makeCtx();
  da._startPoll = (o) => { config = o; };
  da._reloadKatalog = async () => {};
  da.$store.jobs.alleAktualisierenLoading = true;
  da._startKomplettPoll('j1', 42);
  await config.onDone({ result: {} });
  assert.equal(da.$store.jobs.alleAktualisierenLoading, false);
});
