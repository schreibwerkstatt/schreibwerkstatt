// Karte «Geteilte Links»: der stille 5-s-Poll ruht, solange der Buch-Kanal des
// Event-Streams steht (Kommentare und Link-Änderungen kommen dann als Anstoss),
// und tickt nur noch im Sicherheitsabstand — Aufrufe, Lesedauer und Fazit meldet
// kein Anstoss. Ohne Stream bleibt der 5-s-Takt. Doku: docs/share-link.md.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
let source = null;
class FakeEventSource {
  static CLOSED = 2;
  constructor(url) { this.url = url; this.readyState = 1; this.on = {}; source = this; }
  addEventListener(type, cb) { this.on[type] = cb; }
  close() { this.readyState = 2; }
}
globalThis.EventSource = FakeEventSource;
globalThis.window = globalThis;
window.addEventListener = () => {};
window.removeEventListener = () => {};
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.localStorage = storage;
globalThis.sessionStorage = storage;
globalThis.document = { hidden: false, readyState: 'complete', addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {} }) };
const stores = { nav: { selectedBookId: '7' } };
globalThis.Alpine = { data: (name, f) => { if (name === 'shareLinksCard') factory = f; }, store: (n) => stores[n] };
window.__app = { t: (k) => k };

let calls = 0;
let failing = false;
globalThis.fetch = async () => {
  calls += 1;
  if (failing) throw new Error('offline');
  return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const { registerShareLinksCard } = await import('../../public/js/cards/share-links-card.js');
const { startEventStream, setEventStreamBook } = await import('../../public/js/event-stream.js');
registerShareLinksCard();
setEventStreamBook(7);
startEventStream();

const streamUp = () => { source.on.open(); source.on.hello({ data: '{"book":7}' }); };
const streamDown = () => { source.readyState = 0; source.on.error(); };
const flush = () => new Promise((r) => setImmediate(r));
async function advance(seconds) {
  for (let s = 0; s < seconds; s += 5) { mock.timers.tick(5000); await flush(); }
}
async function withCard(run) {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  failing = false;
  const card = factory();
  try {
    await card._loadAndPoll();
    calls = 0;
    await run(card);
  } finally { card._stopPolling(); mock.timers.reset(); }
}

test('offener Stream: 25 s Ruhe, nach 30 s ein Sicherheits-Tick', async () => {
  streamUp();
  await withCard(async () => {
    await advance(25);
    assert.equal(calls, 0);
    await advance(5);
    assert.equal(calls, 1);
    await advance(30);
    assert.equal(calls, 2);
  });
});

test('ohne Stream: weiter alle 5 s; fällt er mitten drin aus, sofort wieder', async () => {
  streamUp();
  await withCard(async () => {
    await advance(10);
    assert.equal(calls, 0);
    streamDown();
    await advance(15);
    assert.equal(calls, 3);
  });
});

test('Anstoss (wake) lädt sofort, auch bei offenem Stream', async () => {
  streamUp();
  await withCard(async (card) => {
    await card._quietRefresh();
    assert.equal(calls, 1);
  });
});

test('gescheiterter Sicherheits-Tick wird nach 5 s wiederholt', async () => {
  streamUp();
  await withCard(async () => {
    failing = true;
    await advance(30);
    assert.equal(calls, 1);
    failing = false;
    await advance(5);
    assert.equal(calls, 2);
    await advance(25);
    assert.equal(calls, 2);
  });
});
