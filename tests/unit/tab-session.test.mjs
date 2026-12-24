// Dupliziertes Tab (public/js/tab-session.js): der kopierte sessionStorage
// trägt die Vermerke abgeschickter Saves des Originals (repo/save-ids.js,
// editor/notebook/sent-saves.js). Das Duplikat darf sie nicht als eigene
// lesen — sonst hielte es einen Server-Stand des Originals für seinen eigenen
// verspäteten Save und überschriebe ihn ungemergt. Ein Neuladen (Original weg)
// behält sie.
import test from 'node:test';
import assert from 'node:assert/strict';

const ls = new Map();
const ss = new Map();
const store = (m) => ({
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => { m.set(k, String(v)); },
  removeItem: (k) => { m.delete(k); },
  key: (i) => [...m.keys()][i] ?? null,
  get length() { return m.size; },
});
globalThis.localStorage = store(ls);
globalThis.sessionStorage = store(ss);

const { ownSaveIds } = await import('../../public/js/repo/save-ids.js');
const { _resetTabSessionForTest } = await import('../../public/js/tab-session.js');

const ENTRY = JSON.stringify([{ id: 'save-1', base: '2026-01-01T00:00:00Z' }]);

test('Duplikat: Original lebt (frisches Lebenszeichen) → geerbte Save-Kennungen fallen', () => {
  ls.clear(); ss.clear(); _resetTabSessionForTest();
  ss.set('sw_tab_session', 'orig-sid');
  ss.set('own_save_ids:notebook:5', ENTRY);
  ss.set('notebook_sent_saves:5', JSON.stringify([{ fp: 'x', base: 'b', at: Date.now() }]));
  ls.set('sw_tab_alive:orig-sid', JSON.stringify({ tab: 'original-tab', at: Date.now() }));
  assert.deepEqual(ownSaveIds('notebook', 5), []);
  assert.equal(ss.has('notebook_sent_saves:5'), false);
  assert.notEqual(ss.get('sw_tab_session'), 'orig-sid', 'eigene Sitzungskennung');
});

test('Neuladen: kein lebendes Original → Save-Kennungen bleiben', () => {
  ls.clear(); ss.clear(); _resetTabSessionForTest();
  ss.set('sw_tab_session', 'orig-sid');
  ss.set('own_save_ids:notebook:6', ENTRY);
  assert.equal(ownSaveIds('notebook', 6).length, 1);
  assert.equal(ss.get('sw_tab_session'), 'orig-sid');
});

test('Lebenszeichen älter als das Stale-Fenster zählt nicht als Original', () => {
  ls.clear(); ss.clear(); _resetTabSessionForTest();
  ss.set('sw_tab_session', 'orig-sid');
  ss.set('own_save_ids:notebook:7', ENTRY);
  ls.set('sw_tab_alive:orig-sid', JSON.stringify({ tab: 'original-tab', at: Date.now() - 60 * 60 * 1000 }));
  assert.equal(ownSaveIds('notebook', 7).length, 1);
});
