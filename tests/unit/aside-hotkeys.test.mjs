// Tastaturweg in die Leiste neben dem Notebook-Editor
// ([public/js/editor/aside-hotkeys.js](../../public/js/editor/aside-hotkeys.js)):
// Markierung → Zitat im Eingabefeld von Abschnitts-Chat bzw. Ideen.
import test from 'node:test';
import assert from 'node:assert/strict';

import { quoteIntoDraft, asideHotkeyMethods } from '../../public/js/editor/aside-hotkeys.js';

const q = (s) => `„${s}“`;

test('leeres Feld: Zitat plus Zeilenumbruch, Caret danach', () => {
  assert.equal(quoteIntoDraft('', 'Sie ging.', q), '„Sie ging.“\n');
});

test('Absatzgrenzen und Mehrfach-Leerraum werden zu einer Zeile', () => {
  assert.equal(quoteIntoDraft('', '  Erster Satz.\n\nZweiter\tSatz. ', q), '„Erster Satz. Zweiter Satz.“\n');
});

test('angefangener Entwurf bleibt vor dem Zitat stehen', () => {
  assert.equal(quoteIntoDraft('Passt das?  \n', 'Sie ging.', q), 'Passt das?\n\n„Sie ging.“\n');
});

test('leere Markierung lässt den Entwurf unverändert', () => {
  assert.equal(quoteIntoDraft('Entwurf', '   ', q), 'Entwurf');
  assert.equal(quoteIntoDraft(undefined, '', q), '');
});

test('Kürzel greift nur mit ⌘/Strg+Shift auf der physischen Ziffer 1/2/9/0', () => {
  const calls = [];
  const root = {
    ...asideHotkeyMethods,
    canOpenPageAside: () => true,
    openPageAsideFromKeyboard(slot) { calls.push(slot); },
  };
  const ev = (o) => ({ preventDefault() { this.prevented = true; }, ...o });
  // DE/CH-Layout: Shift+1 liefert «+», US «!» — entscheidend ist event.code.
  const e1 = ev({ ctrlKey: true, shiftKey: true, code: 'Digit1', key: '+' });
  root.handleAsideHotkey(e1);
  const e2 = ev({ metaKey: true, shiftKey: true, code: 'Digit2', key: '"' });
  root.handleAsideHotkey(e2);
  root.handleAsideHotkey(ev({ ctrlKey: true, code: 'Digit1', key: '1' }));                 // ohne Shift: Browser-Tab
  root.handleAsideHotkey(ev({ ctrlKey: true, shiftKey: true, altKey: true, code: 'Digit1' })); // AltGr
  root.handleAsideHotkey(ev({ ctrlKey: true, shiftKey: true, code: 'Digit8' }));             // Ablage: stash-hotkey.js
  root.handleAsideHotkey(ev({ ctrlKey: true, shiftKey: true, code: 'Digit9' }));             // Referenz
  root.handleAsideHotkey(ev({ ctrlKey: true, shiftKey: true, code: 'Digit0' }));             // Abschnitt daneben
  root.handleAsideHotkey(ev({ ctrlKey: true, shiftKey: true, code: 'Digit4' }));
  assert.deepEqual(calls, ['chat', 'ideen', 'reference', 'peek']);
  assert.ok(e1.prevented && e2.prevented);
});

test('⌘+Shift+3 bis 6 bleiben frei: macOS macht damit Bildschirmfotos', () => {
  for (const n of [3, 4, 5, 6]) {
    let slot = null;
    const root = { ...asideHotkeyMethods, canOpenPageAside: () => true, openPageAsideFromKeyboard(s) { slot = s; } };
    root.handleAsideHotkey({ metaKey: true, shiftKey: true, code: `Digit${n}`, preventDefault() {} });
    assert.equal(slot, null, `Digit${n}`);
  }
});

test('Kürzel ohne offene Leiste-Berechtigung fällt durch', () => {
  let called = false;
  const root = {
    ...asideHotkeyMethods,
    canOpenPageAside: () => false,
    openPageAsideFromKeyboard() { called = true; },
  };
  const e = { ctrlKey: true, shiftKey: true, code: 'Digit1', preventDefault() { this.prevented = true; } };
  root.handleAsideHotkey(e);
  assert.equal(called, false);
  assert.ok(!e.prevented);
});

test('canOpenPageAside: nur Notebook mit offenem Abschnitt, Chat zusätzlich mit Rolle und Inhalt', () => {
  const base = { ...asideHotkeyMethods, showEditorCard: true, currentPage: { id: 1 }, focusActive: false,
    canReview: () => true, currentPageEmpty: false };
  assert.equal(base.canOpenPageAside('chat'), true);
  assert.equal(base.canOpenPageAside('ideen'), true);
  assert.equal(base.canOpenPageAside('reference'), true);
  assert.equal({ ...base, focusActive: true }.canOpenPageAside('reference'), false);
  assert.equal({ ...base, focusActive: true }.canOpenPageAside('ideen'), false);
  assert.equal({ ...base, currentPage: null }.canOpenPageAside('ideen'), false);
  assert.equal({ ...base, showEditorCard: false }.canOpenPageAside('chat'), false);
  assert.equal({ ...base, currentPageEmpty: true }.canOpenPageAside('chat'), false);
  assert.equal({ ...base, currentPageEmpty: true }.canOpenPageAside('ideen'), true);
  assert.equal({ ...base, canReview: () => false }.canOpenPageAside('chat'), false);
});

test('⌘/Strg+Shift+7: zwischen den zwei letzten Leisten, gesperrte übersprungen', async () => {
  const opened = [];
  const root = {
    ...asideHotkeyMethods, asideSlot: 'chat', asideRecent: ['chat', 'kontinuitaet', 'ideen'],
    _asideOpen(s) { return this.asideSlot === s; },
    canOpenPageAside: (s) => s !== 'kontinuitaet',
    async openPageAsideFromKeyboard(s) { opened.push(s); this.asideSlot = s; },
  };
  await root.goLastAside();
  root.asideSlot = null; root.asideRecent = [];
  await root.goLastAside();
  assert.deepEqual(opened, ['ideen', 'chat'], 'zweites Mal ohne Vorgeschichte');
});

// «Kontinuität» geht beim Abschnittswechsel mit, auch auf einen Abschnitt ohne
// Befunde, und der Chat bleibt neben einem leer gelöschten Text: öffnen dürfte man
// beide dort nicht, hinkommen und schliessen schon.
test('Eine offene Leiste bleibt per Kürzel erreichbar, auch wenn sie nicht neu aufgehen dürfte', async () => {
  const focused = [], toggled = [];
  const doc = { activeElement: null, querySelector: (sel) => ({ sel, contains: () => false, closest: () => sel }) };
  const root = {
    ...asideHotkeyMethods, showEditorCard: true, focusActive: false, currentPage: { id: 1 },
    asideSlot: 'chat', asideSecond: 'kontinuitaet', showChatCard: true, kontinuitaetAsideVisible: true,
    canOpenPageAside: () => false, toggleChatCard() { toggled.push('chat'); },
    focusPageAside(s) { focused.push(s); }, returnFromAside() {},
  };
  globalThis.document = doc;
  try {
    doc.activeElement = { closest: () => '#partial-chat .chat-input' };
    await root.goLastAside();
    assert.deepEqual(focused, ['kontinuitaet'], 'Sprung in die andere Hälfte');
    const input = doc.activeElement = { closest: () => null };
    doc.querySelector = (sel) => (sel === 'dialog[open]' ? null : input);
    const e = { ctrlKey: true, shiftKey: true, code: 'Digit1', preventDefault() { this.prevented = true; } };
    root.handleAsideHotkey(e);
    assert.ok(e.prevented);
    await null;
    assert.deepEqual(toggled, ['chat'], 'aus dem Eingabefeld: schliessen');
    root.showChatCard = false;
    const shut = { ...e, prevented: false };
    root.handleAsideHotkey(shut);
    assert.ok(!shut.prevented, 'zu und gesperrt: weiterhin nichts');
  } finally { delete globalThis.document; }
});

test('⌘/Strg+Shift+Punkt: gross, wieder zurück; ohne offene Leiste geht die letzte gross auf', async () => {
  const root = { ...asideHotkeyMethods, editorColumnOpen: true, asideZoom: false, async goLastAside() { this.editorColumnOpen = true; } };
  await root.toggleAsideZoom(); assert.equal(root.asideZoom, true);
  await root.toggleAsideZoom(); assert.equal(root.asideZoom, false);
  root.editorColumnOpen = false;
  await root.toggleAsideZoom(); assert.equal(root.asideZoom, true);
});

test('gehaltene Taste und offener Dialog: die Leisten bleiben, wie sie sind', () => {
  const calls = [];
  const root = {
    ...asideHotkeyMethods, canOpenPageAside: () => true,
    openPageAsideFromKeyboard(s) { calls.push(s); }, goLastAside() { calls.push('last'); }, toggleAsideZoom() { calls.push('zoom'); },
  };
  const press = (code, o = {}) => {
    const e = { ctrlKey: true, shiftKey: true, code, preventDefault() { this.prevented = true; }, ...o };
    root.handleAsideHotkey(e);
    return !!e.prevented;
  };
  const codes = ['Digit1', 'Digit2', 'Digit9', 'Digit0', 'Digit7', 'Period'];
  for (const c of codes) assert.ok(press(c, { repeat: true }), `${c}: auch gehalten nicht an den Browser`);
  assert.deepEqual(calls, []);
  globalThis.document = { querySelector: (sel) => (sel === 'dialog[open]' ? {} : null) };
  for (const c of codes) press(c);
  delete globalThis.document;
  assert.deepEqual(calls, []);
});
