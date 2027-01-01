// Cmd/Strg+S im Notebook-Editor (edit/save-hotkey.js): einmal speichert still,
// zweimal schnell speichert und schliesst den Edit-Modus (wie ✓).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
const { saveHotkeyMethods, DOUBLE_SAVE_MS } = await import('../../public/js/editor/notebook/edit/save-hotkey.js');

function setup(over = {}) {
  const app = { editMode: true, focusActive: false, editSaving: false, currentPage: { id: 7 }, _editSession: 1, ...over };
  window.__app = app;
  const calls = [];
  const card = {
    ...saveHotkeyMethods,
    quickSave() { calls.push('quick'); },
    async saveEdit() { calls.push('save'); },
    _stillEditing: (id, session) => app.editMode && app.currentPage?.id === id && app._editSession === session,
  };
  return { app, card, calls };
}
const ev = (timeStamp, over = {}) => ({ key: 's', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, repeat: false, timeStamp, ...over });

test('zweimal schnell: speichern, dann speichern und schliessen', async () => {
  const { card, calls } = setup();
  await card.handleSaveHotkey(ev(1000));
  await card.handleSaveHotkey(ev(1000 + DOUBLE_SAVE_MS - 50));
  assert.deepEqual(calls, ['quick', 'save']);
});

test('zwei Saves mit Abstand bleiben im Editor', async () => {
  const { card, calls } = setup();
  await card.handleSaveHotkey(ev(1000));
  await card.handleSaveHotkey(ev(1000 + DOUBLE_SAVE_MS + 50));
  assert.deepEqual(calls, ['quick', 'quick']);
});

test('gehaltene Taste und Strg+Shift+S (Synonyme) schliessen nicht', async () => {
  const { card, calls } = setup();
  await card.handleSaveHotkey(ev(1000));
  await card.handleSaveHotkey(ev(1100, { repeat: true }));
  await card.handleSaveHotkey(ev(1200, { shiftKey: true, key: 'S' }));
  assert.ok(!calls.includes('save'));
});

test('Fokus-Editor: zweimal schnell speichert nur', async () => {
  const { card, calls } = setup({ focusActive: true });
  await card.handleSaveHotkey(ev(1000));
  await card.handleSaveHotkey(ev(1100));
  assert.deepEqual(calls, ['quick', 'quick']);
});

test('wartet auf den laufenden Save, bevor geschlossen wird', async () => {
  const { app, card, calls } = setup();
  await card.handleSaveHotkey(ev(1000));
  app.editSaving = true;
  const p = card.handleSaveHotkey(ev(1100));
  await new Promise(r => setTimeout(r, 120));
  assert.deepEqual(calls, ['quick']);
  app.editSaving = false;
  await p;
  assert.deepEqual(calls, ['quick', 'save']);
});

test('Abschnitt während des Wartens gewechselt: nichts schliessen', async () => {
  const { app, card, calls } = setup();
  await card.handleSaveHotkey(ev(1000));
  app.editSaving = true;
  const p = card.handleSaveHotkey(ev(1100));
  app.currentPage = { id: 8 };
  app.editSaving = false;
  await p;
  assert.deepEqual(calls, ['quick']);
});

test('ausserhalb des Edit-Modus passiert nichts', async () => {
  const { card, calls } = setup({ editMode: false });
  await card.handleSaveHotkey(ev(1000));
  await card.handleSaveHotkey(ev(1100));
  assert.deepEqual(calls, []);
});
