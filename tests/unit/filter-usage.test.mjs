// Nutzungs-Event `filter.use` (public/js/filter-usage.js): gezählt wird nur, was
// der User an einem Filter ändert — nicht Restaurieren, Reset, Sprung-Filter,
// Buchwechsel oder eine unsichtbare Karte. Nie der Wert.
import test from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const nav = { selectedBookId: 7 };
globalThis.window = { Alpine: { store: () => nav }, __app: { showX: true } };
const sent = [];
globalThis.fetch = async (url, opt) => { sent.push(JSON.parse(opt.body)); return { ok: true }; };

const { SETTLE_MS } = await import('../../public/js/filter-usage.js');
const { watchFilterScopes, restoreFilterScopes, resetFilterScopes, markJumpFilter } = await import('../../public/js/filter-persist.js');
const { watchFilterUsage, syncFilterUsage } = await import('../../public/js/filter-usage.js');

const tick = () => Promise.resolve();
const events = () => sent.splice(0).map(b => ({ ...b.meta, book: b.book_id }));

// Host mit $watch-Ersatz: `fire()` steht für den Alpine-Flush nach einer Mutation.
async function setup(t, spec, { persisted = true } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sent.length = 0;
  nav.selectedBookId = 7;
  window.__app.showX = true;
  const host = { ...structuredClone(spec.defaults) };
  const cbs = new Set();
  const ctx = { $watch: (_g, cb) => cbs.add(cb) };
  if (persisted) watchFilterScopes(ctx, host, [spec], { email: () => 'a@b.ch', bookId: () => nav.selectedBookId, flag: 'showX' });
  else watchFilterUsage(ctx, host, [spec], { flag: 'showX' });
  await tick();
  return { host, fire: () => cbs.forEach(cb => cb()), settle: () => t.mock.timers.tick(SETTLE_MS) };
}
const spec = (scope) => ({ scope, defaults: { q: '', kind: '', fold: [] }, usageSkip: ['fold'] });

test('Tippen zählt einmal, ohne Wert; Leeren als clear', async (t) => {
  const { host, fire, settle } = await setup(t, spec('a'));
  for (const q of ['g', 'ge', 'geheim']) { host.q = q; fire(); }
  settle();
  assert.ok(!JSON.stringify(sent).includes('geheim'));
  assert.deepEqual(events(), [{ filter: 'a', field: 'q', action: 'set', book: 7 }]);
  host.q = ''; fire(); settle();
  assert.deepEqual(events(), [{ filter: 'a', field: 'q', action: 'clear', book: 7 }]);
});

test('kurz an und wieder aus sowie usageSkip-Felder zählen nicht', async (t) => {
  const { host, fire, settle } = await setup(t, spec('b'));
  host.kind = 'x'; fire(); host.kind = ''; fire(); settle();
  host.fold = ['p:1']; fire(); settle();
  assert.deepEqual(events(), []);
});

test('Restaurieren, Reset und Sprung-Filter zählen nicht', async (t) => {
  const s = spec('c');
  const { host, fire, settle } = await setup(t, s);
  mem.set('x', '1');
  host.kind = 'x'; fire(); settle(); events();
  resetFilterScopes(host, [s]); fire(); settle();
  host.kind = 'jump'; markJumpFilter('c', host); fire(); settle();
  restoreFilterScopes(host, [s], 'a@b.ch', 7); fire(); settle();
  assert.deepEqual(events(), []);
});

test('Buchwechsel meldet die offene Eingabe fürs alte Buch, den Reset nicht', async (t) => {
  const { host, fire, settle } = await setup(t, spec('d'), { persisted: false });
  host.kind = 'x'; fire();
  nav.selectedBookId = 8; host.kind = ''; fire(); settle();
  assert.deepEqual(events(), [{ filter: 'd', field: 'kind', action: 'set', book: 7 }]);
  host.kind = 'y'; fire(); settle();
  assert.deepEqual(events(), [{ filter: 'd', field: 'kind', action: 'set', book: 8 }]);
});

test('unsichtbare Karte und syncFilterUsage zählen nicht', async (t) => {
  const { host, fire, settle } = await setup(t, spec('e'), { persisted: false });
  window.__app.showX = false; host.kind = 'x'; fire(); settle();
  window.__app.showX = true; host.kind = 'y'; syncFilterUsage('e'); fire(); settle();
  assert.deepEqual(events(), []);
});
