// ⌘/Strg+Shift+O = neues Gespräch, in allen fünf Chats (public/js/chat/chat-new-hotkey.js).
import test from 'node:test';
import assert from 'node:assert/strict';

import { isNewChatHotkey, handleNewChatHotkey } from '../../public/js/chat/chat-new-hotkey.js';

const ev = (over = {}) => {
  const e = {
    key: 'O', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false,
    repeat: false, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, ...over,
  };
  return e;
};
const setup = (over = {}) => {
  const calls = [];
  return {
    calls,
    deps: {
      input: () => ({ getClientRects: () => [{}], focus: () => calls.push('focus') }),
      busy: () => false,
      start: async () => { calls.push('start'); },
      ...over,
    },
  };
};

test('Erkennung: Strg und ⌘, Gross- wie Kleinbuchstabe, keine Nachbarkürzel', () => {
  assert.ok(isNewChatHotkey(ev()));
  assert.ok(isNewChatHotkey(ev({ key: 'o', ctrlKey: false, metaKey: true })));
  assert.ok(!isNewChatHotkey(ev({ shiftKey: false })));
  assert.ok(!isNewChatHotkey(ev({ altKey: true })));
  assert.ok(!isNewChatHotkey(ev({ ctrlKey: false })));
  assert.ok(!isNewChatHotkey(ev({ key: 'P' })));
});

test('sichtbarer Chat: neues Gespräch, danach Cursor im Eingabefeld', async () => {
  const { calls, deps } = setup();
  const e = ev();
  await handleNewChatHotkey(e, deps);
  assert.deepEqual(calls, ['start', 'focus']);
  assert.ok(e.defaultPrevented);
});

test('unsichtbarer Chat lässt die Taste dem Browser', async () => {
  for (const input of [() => null, () => ({ getClientRects: () => [] })]) {
    const { calls, deps } = setup({ input });
    const e = ev();
    await handleNewChatHotkey(e, deps);
    assert.deepEqual(calls, []);
    assert.ok(!e.defaultPrevented);
  }
});

test('laufende Antwort und gehaltene Taste: nichts anlegen, Browser-Kürzel trotzdem unterdrückt', async () => {
  for (const [eOver, dOver] of [[{}, { busy: () => true }], [{ repeat: true }, {}]]) {
    const { calls, deps } = setup(dOver);
    const e = ev(eOver);
    await handleNewChatHotkey(e, deps);
    assert.deepEqual(calls, []);
    assert.ok(e.defaultPrevented);
  }
});

test('schon verbrauchtes Ereignis wird nicht ein zweites Mal bedient', async () => {
  const { calls, deps } = setup();
  await handleNewChatHotkey(ev({ defaultPrevented: true }), deps);
  assert.deepEqual(calls, []);
});
