// entityPicker «chapter» (Kapitel-Picker der Plot-Beats, plot-beat-edit.html +
// plot-board-grid.html): nur echte Kapitel. Kapitellose Abschnitte stehen im
// Navigationsbaum als Solo-Items (type 'chapter', solo, id 'solo-<pageId>')
// und dürfen nicht als Kapitel wählbar sein.
import test from 'node:test';
import assert from 'node:assert/strict';

const tree = [
  { type: 'chapter', id: 'solo-7', name: 'Vorwort', solo: true, pages: [{ id: 7, name: 'Vorwort' }] },
  { type: 'chapter', id: 1, name: 'Kapitel 1', solo: false, pages: [{ id: 8, name: 'Kapitel 1' }] },
  { type: 'chapter', id: 2, name: 'Kapitel 2', solo: false, pages: [] },
];
let factory = null;
globalThis.window = {
  Alpine: {
    data(name, fn) { if (name === 'entityPicker') factory = fn; },
    store(name) { return name === 'nav' ? { tree } : {}; },
  },
};

const { registerEntityPicker } = await import('../../public/js/cards/entity-picker.js');

test('entityPicker chapter: Solo-Abschnitte sind kein Kapitel', () => {
  registerEntityPicker();
  const picker = factory({ entity: 'chapter' });
  assert.deepEqual(picker.options.map(o => o.value), [1, 2]);
});
