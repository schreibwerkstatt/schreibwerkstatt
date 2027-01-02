// ⌘/Strg+Shift+1 = Chat der offenen Karte (public/js/chat/chat-open-hotkey.js).
import test from 'node:test';
import assert from 'node:assert/strict';

import { isOpenChatHotkey, handleOpenChatHotkey, handleLeaveChatKey, bookChatHotkeyMethods } from '../../public/js/chat/chat-open-hotkey.js';

const ev = (over = {}) => ({
  code: 'Digit1', key: '+', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false,
  repeat: false, defaultPrevented: false,
  preventDefault() { this.defaultPrevented = true; }, ...over,
});

function panel({ open = false, active = null } = {}) {
  const calls = [];
  const field = { focus: () => calls.push('focus') };
  const origin = { el: null };
  globalThis.document = { body: {}, activeElement: active === 'field' ? field : active, querySelector: () => null };
  return { calls, origin, deps: { isOpen: () => open, toggle: async () => { calls.push('toggle'); }, input: () => field, origin } };
}

test('Erkennung über die physische Ziffer, mit Strg oder ⌘', () => {
  assert.ok(isOpenChatHotkey(ev()));
  assert.ok(isOpenChatHotkey(ev({ ctrlKey: false, metaKey: true, key: '!' })));
  for (const o of [{ shiftKey: false }, { altKey: true }, { ctrlKey: false }, { code: 'Digit2' }]) assert.ok(!isOpenChatHotkey(ev(o)));
});

test('Panel zu → öffnen; offen mit Fokus anderswo → nur hineinspringen', async () => {
  const card = { isConnected: true, focus() {} };
  const a = panel({ active: card });
  await handleOpenChatHotkey(ev(), a.deps);
  assert.deepEqual(a.calls, ['toggle']);
  const b = panel({ open: true, active: card });
  await handleOpenChatHotkey(ev(), b.deps);
  assert.deepEqual(b.calls, ['focus']);
  assert.equal(b.origin.el, card);
});

test('Fokus im Eingabefeld → schliessen', async () => {
  const { calls, deps } = panel({ open: true, active: 'field' });
  await handleOpenChatHotkey(ev(), deps);
  assert.deepEqual(calls, ['toggle']);
});

// Läuft das Gespräch in einem anderen Tab, ist das Feld gesperrt und nimmt keinen Fokus.
test('Gesperrtes Eingabefeld: in die Leiste springen, von dort schliessen', async () => {
  const { calls, deps } = panel({ open: true, active: { closest: () => null } });
  const button = { getClientRects: () => [1], focus() { calls.push('leiste'); document.activeElement = button; } };
  const aside = { contains: (el) => el === button, querySelectorAll: (sel) => (sel.startsWith('button') ? [button] : []) };
  Object.assign(deps.input(), { disabled: true, closest: () => aside });
  globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  await handleOpenChatHotkey(ev(), deps);
  await handleOpenChatHotkey(ev(), deps);
  delete globalThis.getComputedStyle;
  assert.deepEqual(calls, ['leiste', 'toggle']);
});

test('Esc gilt nur im Eingabefeld des offenen Chats', () => {
  const { deps } = panel({ open: true, active: 'field' });
  for (const o of [{ target: {} }, { target: deps.input(), isComposing: true }, { target: deps.input(), defaultPrevented: true }]) {
    const e = ev({ key: 'Escape', ...o });
    deps.origin.el = { isConnected: true, getClientRects: () => assert.fail('kein Rücksprung') };
    handleLeaveChatKey(e, deps);
    assert.ok(deps.origin.el);
  }
});

test('gehaltene oder schon verbrauchte Taste löst nichts aus', async () => {
  for (const o of [{ repeat: true }, { defaultPrevented: true }]) {
    const { calls, deps } = panel();
    await handleOpenChatHotkey(ev(o), deps);
    assert.deepEqual(calls, []);
  }
});

test('Buch-Chat: nicht aus Editoren und nicht aus Karten mit eigenem Chat', () => {
  panel();
  const run = (flags) => {
    let opened = false;
    const e = ev();
    bookChatHotkeyMethods.handleBookChatHotkey.call({ openBookChatFromKeyboard() { opened = true; }, ...flags }, e);
    assert.equal(e.defaultPrevented, opened);
    return opened;
  };
  for (const f of ['showEditorCard', 'showBookEditorCard', 'focusActive', 'showPlotCard', 'showIdeenBoardCard', 'showRechercheCard']) {
    assert.equal(run({ showBookChatCard: true, [f]: true }), false, f);
  }
  assert.equal(run({ showBookChatCard: true }), true);
});
