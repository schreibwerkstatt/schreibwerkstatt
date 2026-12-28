// Einklappbare Strang-Zeilen im Plot-Grid (public/js/book/plot/board-ui.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { selectedBookId: 7 };
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
globalThis.window = globalThis.window || {};
window.__app = { t: (k) => k };
window.Alpine = { store: (n) => (n === 'nav' ? nav : { currentUser: { email: 'a@b' } }) };
globalThis.Alpine = window.Alpine;

const { plotMethods } = await import('../../public/js/book/plot.js');
const { plotBoardUiState } = await import('../../public/js/book/plot/board-ui.js');

const card = (extra = {}) => Object.assign({
  _memos: {}, ...plotBoardUiState(),
  acts: [{ id: 1, position: 0, thread_id: null }], threads: [{ id: 3, position: 0 }],
  beats: [{ id: 5, act_id: 1, thread_id: 3, status: 'geplant' }, { id: 6, act_id: 1, thread_id: null, status: 'geplant' }],
  plotFilters: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' },
  verworfenOpen: {}, $nextTick() {},
}, plotMethods, extra);

test('Einklappen je Strang und «ohne Strang», gemerkt pro Buch', () => {
  mem.clear(); nav.selectedBookId = 7;
  const c = card();
  c.toggleThreadCollapsed(3);
  c.toggleThreadCollapsed(null);
  const neu = card();
  neu._loadCollapsed();
  assert.equal(neu.isThreadCollapsed(3), true);
  assert.equal(neu.isThreadCollapsed(null), true);
  assert.equal(neu.isActCollapsed(3), false, 'Akte und Stränge teilen keinen Zustand');
  nav.selectedBookId = 8;
  neu._loadCollapsed();
  assert.equal(neu.isThreadCollapsed(3), false);
  nav.selectedBookId = 7;
});

test('eingeklappter Strang verbirgt nur seine Beats; das flache Board kennt ihn nicht', () => {
  mem.clear();
  const c = card();
  c.toggleThreadCollapsed(3);
  assert.equal(c._beatHiddenInView(c.beats[0]), true);
  assert.equal(c._beatHiddenInView(c.beats[1]), false);
  c.toggleThreadCollapsed(null);
  c.threads = [];
  assert.equal(c._beatHiddenInView(c.beats[1]), false);
});

test('Sprung auf einen Beat und Verschieben dorthin klappen den Strang auf', async () => {
  mem.clear();
  const c = card();
  c.toggleThreadCollapsed(3);
  c._revealBeat(c.beats[0]);
  assert.equal(c.isThreadCollapsed(3), false);

  c.toggleThreadCollapsed(3);
  c._moveBeatVia = async () => {};
  await c.moveBeatTo(c.beats[1], 1, 3);
  assert.equal(c.isThreadCollapsed(3), false);
});

test('Brainstorm-Lauf öffnen klappt Akt und Strang seiner Zelle auf', () => {
  mem.clear();
  const opened = [];
  const c = card({ openBrainstormRun: (r) => opened.push(r.id) });
  c.toggleThreadCollapsed(3);
  c.toggleActCollapsed(1);
  c.openBrainstormRunChecked({ id: 9, act_id: 1, thread_id: 3 });
  assert.deepEqual([c.isThreadCollapsed(3), c.isActCollapsed(1), opened], [false, false, [9]]);
});
