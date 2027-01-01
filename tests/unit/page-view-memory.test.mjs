// Merker je Abschnitt für Zurück/Vorwärts und Neuladen (app/page-view-memory.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.sessionStorage = {
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => { data.set(k, String(v)); },
};
globalThis.window = globalThis;
globalThis.document = { querySelector: () => null };

const {
  flushAsideRestore, offerAsideRestore, readTextAnchor, recallPageView, registerAsideMemory,
  rememberPageView, takeAsideRestore,
} = await import('../../public/js/app/page-view-memory.js');

const root = (over = {}) => ({ currentPage: { id: 7 }, showEditorCard: true, originalHtml: '<p>x</p>', asideSlot: null, ...over });
test.beforeEach(() => { data.clear(); offerAsideRestore(0, null); globalThis.__app = root(); });

test('merkt Leiste samt Kartenstand, auch ein «zu»', () => {
  const off = registerAsideMemory('reference', { read: () => ({ tab: 'orte' }) });
  rememberPageView(root({ asideSlot: 'reference' }));
  assert.deepEqual(recallPageView('7'), { slot: 'reference', detail: { tab: 'orte' }, text: null });
  rememberPageView(root());
  assert.equal(recallPageView(7).slot, null);
  assert.equal(recallPageView(8), null);
  off();
});

test('noch nicht geladener Abschnitt überschreibt den guten Stand nicht', () => {
  rememberPageView(root({ asideSlot: 'ideen' }));
  rememberPageView(root({ originalHtml: null }));
  rememberPageView(root({ showEditorCard: false }));
  assert.equal(recallPageView(7).slot, 'ideen');
});

test('höchstens 100 Abschnitte, die jüngsten bleiben; kaputter Speicher zählt als leer', () => {
  for (let i = 1; i <= 120; i++) rememberPageView(root({ currentPage: { id: i } }));
  assert.equal(recallPageView(20), null);
  assert.ok(recallPageView(21));
  data.set('page_view_memory', '{kaputt');
  assert.equal(recallPageView(21), null);
});

test('gemerkte Leiste, die es nicht gibt, fällt weg; die andere bleibt', () => {
  rememberPageView(root({ asideSlot: 'ideen', asideSecond: 'chat' }));
  const raw = data.get('page_view_memory');
  assert.equal(recallPageView(7).second.slot, 'chat');
  data.set('page_view_memory', raw.replace('"chat"', '"ablage"'));
  assert.equal(recallPageView(7).slot, 'ideen');
  assert.equal('second' in recallPageView(7), false);
});

test('Stand wird genau einmal abgeholt, nur von der richtigen Leiste und für den offenen Abschnitt', () => {
  offerAsideRestore(7, { slot: 'chat', detail: { sessionId: 3 } });
  assert.equal(takeAsideRestore('ideen'), null);
  assert.deepEqual(takeAsideRestore('chat'), { sessionId: 3 });
  assert.equal(takeAsideRestore('chat'), null);
  offerAsideRestore(9, { slot: 'chat', detail: {} });
  assert.equal(takeAsideRestore('chat'), null);
});

test('nicht abgeholter Stand geht an restore der Karte und bleibt nicht liegen', () => {
  const got = [];
  const off = registerAsideMemory('chat', { restore: (d) => got.push(d) });
  offerAsideRestore(7, { slot: 'chat', detail: { sessionId: 3 } });
  flushAsideRestore();
  flushAsideRestore();
  assert.deepEqual(got, [{ sessionId: 3 }]);
  offerAsideRestore(7, { slot: 'ideen' });
  flushAsideRestore();
  assert.equal(takeAsideRestore('ideen'), null);
  off();
});

test('Textstelle: oberster sichtbarer Block mit Versatz, ganz oben kein Eintrag', () => {
  const block = (bid, top, bottom) => ({ getAttribute: () => bid, getBoundingClientRect: () => ({ top, bottom }) });
  const view = (scrollTop, children) => ({ scrollTop, children, getBoundingClientRect: () => ({ top: 100, height: 400 }) });
  assert.equal(readTextAnchor(view(0, [block('a', 100, 300)])), null);
  assert.deepEqual(readTextAnchor(view(250, [block('a', -150, 50), block('b', 50, 250)])), { bid: 'b', index: 1, offset: 50 });
});
