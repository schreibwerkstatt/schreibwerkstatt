// Ablauf der Stil-Karte (public/js/cards/stil-card.js + public/js/book/stil-heatmap.js):
// Laden, gezieltes Nachrechnen veralteter Abschnitte, Buchwechsel, Drilldown.
// Ohne Alpine: die Karte wird aus ihrer Factory gebaut, `fetch` und die
// Fenster-Events sind Attrappen.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const navStore = { selectedBookId: 1, pages: [] };
const rootStub = { showStilCard: true, t: (k) => k, _kapitelLabel: () => null };
const listeners = new Map();
let factory = null;
globalThis.Alpine = {
  store: (n) => (n === 'nav' ? navStore : { uiLocale: 'de' }),
  data: (_name, f) => { factory = f; },
};
globalThis.window = {
  __app: rootStub,
  Alpine: globalThis.Alpine,
  addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
  removeEventListener() {},
  dispatchEvent() {},
};

// Antworten je URL-Präfix; jeder Aufruf wird protokolliert.
let routes = {};
const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  calls.push(`${opts.method || 'GET'} ${url}`);
  const key = Object.keys(routes).find(k => url.startsWith(k));
  const r = key ? routes[key] : { status: 404, body: {} };
  const body = typeof r.body === 'function' ? r.body() : r.body;
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: async () => body,
    clone() { return this; },
  };
};

const { registerStilCard } = await import('../../public/js/cards/stil-card.js');
registerStilCard();

function makeCard() {
  for (const k of listeners.keys()) listeners.delete(k);
  const card = factory();
  card.$watch = () => {};
  card.init();
  return card;
}

const heatmap = (over = {}) => ({ chapters: [], tree: [], needsSync: false, stalePages: 0, chapterOpeners: [], ...over });

test('runStilSync: ein Ladefehler nach dem Nachrechnen bleibt sichtbar', async () => {
  const card = makeCard();
  routes = {
    '/sync/style/1': { status: 200, body: { ok: true, computed: 2 } },
    '/history/style-stats/1': { status: 500, body: { error_code: 'INTERNAL' } },
  };
  await card.runStilSync({ full: false });
  assert.notEqual(card.stilStatus, '', 'Fehler steht im Status');
  assert.match(card.stilStatus, /common\.errorColon/);
  assert.equal(card.stilSyncing, false);
});

test('runStilSync: Erfolg räumt den Spinner', async () => {
  const card = makeCard();
  routes = {
    '/sync/style/1': { status: 200, body: { ok: true, computed: 0 } },
    '/history/style-stats/1': { status: 200, body: heatmap() },
  };
  await card.runStilSync({ full: false });
  assert.equal(card.stilStatus, '');
});

test('Buchwechsel bei offener Karte: lädt das neue Buch und rechnet dessen veraltete Abschnitte nach', async () => {
  const card = makeCard();
  card.stilData = heatmap({ chapters: [{ key: '9' }] });
  card.stilExpanded = { 9: true };
  navStore.selectedBookId = 2;
  calls.length = 0;
  let stale = true;
  routes = {
    '/history/style-stats/2': { status: 200, body: () => heatmap({ needsSync: stale, stalePages: stale ? 1 : 0 }) },
    '/sync/style/2': { status: 200, body: () => { stale = false; return { ok: true, computed: 1 }; } },
  };
  try {
    for (const fn of listeners.get('book:changed') || []) await fn({ detail: { bookId: 2 } });
    assert.deepEqual([...calls], ['GET /history/style-stats/2', 'POST /sync/style/2', 'GET /history/style-stats/2']);
    assert.deepEqual(card.stilExpanded, {}, 'Klapp-Zustand des alten Buchs zurückgesetzt');
    assert.equal(card.stilData.needsSync, false);
  } finally {
    navStore.selectedBookId = 1;
  }
});

test('Drilldown: ein Ladefehler ist ein Fehlerzustand, keine leere Trefferliste', async () => {
  const card = makeCard();
  routes = { '/history/style-samples/1': { status: 500, body: { error_code: 'INTERNAL' } } };
  await card.toggleStilDetail('5', 'filler_per1k');
  assert.ok(card.stilDetail, 'Panel offen');
  assert.ok(card.stilDetail.error, 'Fehlertext gesetzt');
  assert.deepEqual(card.stilDetail.entries, []);
  assert.equal(card.stilDetailLoading, false);
});

test('Drilldown: Erfolg trägt keinen Fehler', async () => {
  const card = makeCard();
  routes = { '/history/style-samples/1': { status: 200, body: { chapterName: 'K', entries: [{ page_id: 3 }] } } };
  await card.toggleStilDetail('5', 'filler_per1k');
  assert.equal(card.stilDetail.error, '');
  assert.equal(card.stilDetail.entries.length, 1);
});
