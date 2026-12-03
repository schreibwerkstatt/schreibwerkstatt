// Bucheditor: Tastatur an Suchleiste, Titel-Kopf und Text — Enter während einer
// IME-Komposition (Japanisch, Chinesisch …) bestätigt die Zeichenwahl und darf
// weder springen, ersetzen noch das Feld verlassen. Dazu Enter im Ersetzen-Feld
// und der Titel-Kopf, dessen Eingabe einen gescheiterten Save übersteht.
// Notebook-Finder (editor/find.js) teilt die Suchleisten-Tastatur.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window: dom } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = dom;
globalThis.document = dom.document;
const statusCalls = [];
window.__app = {
  t: (k) => k,
  setStatus: (...a) => statusCalls.push(a),
  canEdit: () => true,
  currentBuchtyp: () => 'journalismus',
};

const { bookEditorFindMethods } = await import('../../public/js/cards/book-editor/find.js');
const { editorFindCardMethods } = await import('../../public/js/editor/find.js');
const { bookEditorHeadMethods } = await import('../../public/js/cards/book-editor/head.js');
const { bookEditorActivationMethods } = await import('../../public/js/cards/book-editor/activation.js');

function key(k, extra = {}) {
  let prevented = false;
  return {
    key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, keyCode: 0,
    preventDefault() { prevented = true; },
    get defaultPrevented() { return prevented; },
    ...extra,
  };
}

function findCtx(methods) {
  const calls = [];
  return Object.assign(Object.create(methods), {
    calls,
    findNext: () => calls.push('next'),
    findPrev: () => calls.push('prev'),
    closeFind: () => calls.push('close'),
    replaceCurrent: () => calls.push('replace'),
    replaceAll: () => calls.push('replaceAll'),
  });
}

for (const [name, methods] of [['Bucheditor', bookEditorFindMethods], ['Notebook-Finder', editorFindCardMethods]]) {
  test(`${name}: Enter in der Suchleiste springt, Shift+Enter zurück, Esc schliesst`, () => {
    const c = findCtx(methods);
    c.onFindKeydown(key('Enter'));
    c.onFindKeydown(key('Enter', { shiftKey: true }));
    c.onFindKeydown(key('Escape'));
    assert.deepEqual(c.calls, ['next', 'prev', 'close']);
  });

  test(`${name}: Enter während IME-Komposition → kein Sprung, kein preventDefault`, () => {
    const c = findCtx(methods);
    const e = key('Enter', { isComposing: true });
    c.onFindKeydown(e);
    const safari = key('Enter', { keyCode: 229 });
    c.onFindKeydown(safari);
    assert.deepEqual(c.calls, []);
    assert.equal(e.defaultPrevented, false, 'sonst verschluckt der Handler die Zeichen-Übernahme');
  });
}

test('Bucheditor: Enter im Ersetzen-Feld ersetzt, Cmd/Ctrl+Enter ersetzt alle, IME nichts', () => {
  const c = findCtx(bookEditorFindMethods);
  c.onReplaceKeydown(key('Enter'));
  c.onReplaceKeydown(key('Enter', { metaKey: true }));
  c.onReplaceKeydown(key('Enter', { ctrlKey: true }));
  c.onReplaceKeydown(key('Enter', { isComposing: true }));
  c.onReplaceKeydown(key('a'));
  assert.deepEqual(c.calls, ['replace', 'replaceAll', 'replaceAll']);
});

test('Titel-Kopf: Enter beendet Dachzeile, nicht aber während IME-Komposition', () => {
  let blurred = 0;
  const target = { blur: () => { blurred++; } };
  bookEditorHeadMethods.headKeydown('dachzeile', key('Enter', { target, isComposing: true }));
  assert.equal(blurred, 0);
  bookEditorHeadMethods.headKeydown('dachzeile', key('Enter', { target }));
  assert.equal(blurred, 1);
});

test('Titel-Kopf: gescheiterter Save lässt die Eingabe im Feld stehen', async () => {
  statusCalls.length = 0;
  const ctx = Object.assign(Object.create(bookEditorHeadMethods), {
    heads: { 5: { dachzeile: 'alt', titel: '', lead: '' } },
    _canEdit: () => true,
  });
  const el = { value: 'neu getippt', style: {}, scrollHeight: 20 };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  try {
    await ctx.headSave({ pageId: 5 }, 'dachzeile', el);
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(el.value, 'neu getippt', 'sonst ist der getippte Text weg');
  assert.equal(ctx.headValue(5, 'dachzeile'), 'alt', 'bestätigter Stand bleibt der des Servers');
  assert.match(statusCalls[0][0], /headline\.saveError/);
});

test('Titel-Kopf: ungespeichertes Feld zählt als offen; Cmd+S-Flush schickt es per Blur ab', () => {
  const root = document.createElement('div');
  root.innerHTML = '<textarea class="book-editor-head__field" data-head-page="5" data-head-field="titel"></textarea>';
  document.body.appendChild(root);
  const el = root.querySelector('textarea');
  const ctx = { ...bookEditorHeadMethods, heads: { 5: { dachzeile: '', titel: 'Alt', lead: '' } }, $root: root };
  // linkedom kennt keinen Fokus: activeElement für den Test stellen.
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => el });
  try {
    el.value = 'Alt';
    assert.equal(ctx._headPending(), false, 'unverändert → nichts offen');
    el.value = 'Neu';
    assert.equal(ctx._headPending(), true, 'getippt, nicht verlassen → offen');
    let blurred = false;
    el.blur = () => { blurred = true; };
    assert.equal(ctx._headFlush(), true);
    assert.equal(blurred, true, 'Blur löst den regulären headSave aus');
  } finally {
    delete document.activeElement;
    root.remove();
  }
});

test('Shift+Enter im Text: nicht während IME-Komposition; sonst Umbruch + Undo-Schritt', () => {
  const exec = [];
  document.execCommand = (cmd) => { exec.push(cmd); return true; };
  const pushes = [];
  const ctx = Object.assign(Object.create(bookEditorActivationMethods), {
    activePageId: 3,
    _historyKeydown: () => false,
    _markBlockDirty: () => {},
    _historyPushSoon: (id) => pushes.push(id),
  });
  const block = { pageId: 3, html: '' };
  const currentTarget = { innerHTML: '<p>a<br>b</p>' };
  const ime = key('Enter', { shiftKey: true, isComposing: true, currentTarget });
  ctx.onBlockKeydown(block, ime);
  assert.deepEqual(exec, []);
  assert.equal(ime.defaultPrevented, false);
  ctx.onBlockKeydown(block, key('Enter', { shiftKey: true, currentTarget }));
  assert.deepEqual(exec, ['insertLineBreak']);
  assert.equal(block.html, '<p>a<br>b</p>');
  assert.deepEqual(pushes, [3], 'Umbruch ist ein Undo-Schritt wie jede Eingabe');
});
