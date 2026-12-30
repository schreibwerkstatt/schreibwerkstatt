// Sprung von einer Kachel der Buchübersicht in die Buchentwicklung: Kennzahl und
// Zeitraum müssen auch beim ERSTEN Öffnen ankommen (die Karte wird erst mit dem
// Partial montiert), und der Sprung darf die gemerkte Vorgabe nicht überschreiben.
import test from 'node:test';
import assert from 'node:assert/strict';

const target = new EventTarget();
const stores = { session: { currentUser: { email: 'a@b.c' } }, nav: { selectedBookId: 7 } };
let factory = null;
const Alpine = { store: (n) => stores[n] || {}, data: (_n, f) => { factory = f; } };
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
globalThis.Alpine = Alpine;
globalThis.window = Object.assign(target, { Alpine, __app: null, localStorage: globalThis.localStorage });

const { registerBookStatsCard } = await import('../../public/js/cards/book-stats-card.js');
const { formatMethods } = await import('../../public/js/book-overview/format.js');
const { getUserPref, setUserPref } = await import('../../public/js/local-prefs.js');
registerBookStatsCard();
const tile = { ...formatMethods, overviewCanOpen: () => true };

function mountCard() {
  const card = factory();
  const watchers = {};
  Object.assign(card, {
    $watch(key, fn) { if (typeof key === 'string') watchers[key] = fn; },
    $nextTick: (fn) => fn(), $el: { closest: () => null, addEventListener() {} },
    renderStatsChart() { this.rendered = (this.rendered || 0) + 1; },
    async loadBookStats() { this.loadedWith = [this.bookStatsMetric, this.bookStatsRange]; },
  });
  const proxy = new Proxy(card, {
    set(o, k, v) { const old = o[k]; o[k] = v; if (old !== v) watchers[k]?.(v, old); return true; },
  });
  proxy.init();
  return proxy;
}

test('erster Sprung: die eben montierte Karte lädt mit Kennzahl und Zeitraum der Kachel', async () => {
  setUserPref('a@b.c', 'bookStatsMetric', 'words');
  let card = null;
  const app = { showBookStatsCard: false, async toggleBookStatsCard() { this.showBookStatsCard = true; card = mountCard(); } };
  globalThis.window.__app = app;
  await tile._openLengthStats(7, 'delta_chars');
  assert.equal(card.bookStatsMetric, 'delta_chars');
  assert.equal(card.bookStatsRange, 7);
  assert.equal(getUserPref('a@b.c', 'bookStatsMetric', 'chars'), 'words', 'gemerkte Vorgabe bleibt');
  // Eine Wahl von Hand wird weiter gemerkt.
  card.bookStatsMetric = 'tok';
  assert.equal(getUserPref('a@b.c', 'bookStatsMetric', 'chars'), 'tok');
  card._lifecycle.destroy();
});

test('Karte steht schon: Sprung wählt um und zeichnet neu', async () => {
  const card = mountCard();
  card.bookStatsData = [{}];
  globalThis.window.__app = { showBookStatsCard: true, toggleBookStatsCard() { throw new Error('würde schliessen'); } };
  await tile._openLengthStats(365, 'words');
  assert.equal(card.bookStatsMetric, 'words');
  assert.equal(card.bookStatsRange, 365);
  assert.equal(card.rendered, 1);
});
