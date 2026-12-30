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
const { bookEditorActivationMethods, caretAtLineEdge } = await import('../../public/js/cards/book-editor/activation.js');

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

// Kopf-Kontext mit eigener, noch nicht bestätigter Eingabe (`headInputs`).
function headCtx(heads) {
  return Object.assign(Object.create(bookEditorHeadMethods), {
    heads, headInputs: {}, activePageId: null, _canEdit: () => true,
  });
}

const jsonFetch = (body) => async () => ({
  ok: true, status: 200, headers: { get: () => 'application/json' },
  json: async () => body, text: async () => JSON.stringify(body),
});

async function withFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  try { return await fn(); } finally { globalThis.fetch = orig; }
}

test('Titel-Kopf: Antwort des vorigen Feldes überschreibt die Eingabe im nächsten nicht', async () => {
  // Ablauf: Dachzeile tippen, Tab ins Titel-Feld, weitertippen — dann kommt die
  // Antwort zur Dachzeile und setzt `heads` neu. Das Titel-Feld zeigt danach
  // weiter, was getippt wurde, nicht den alten Server-Stand.
  const ctx = headCtx({ 5: { dachzeile: '', titel: 'Alt', lead: '' } });
  ctx.headInput({ pageId: 5 }, 'dachzeile', { value: 'DACH' });
  const titel = { value: 'Neu getippt' };
  await withFetch(jsonFetch({ headline: { dachzeile: 'DACH', titel: 'Alt' } }), async () => {
    const pending = ctx.headSave({ pageId: 5 }, 'dachzeile', { value: 'DACH' });
    ctx.headInput({ pageId: 5 }, 'titel', titel);
    await pending;
  });
  assert.equal(ctx.headValue(5, 'dachzeile'), 'DACH');
  assert.equal(ctx.headFieldValue(5, 'dachzeile'), 'DACH');
  assert.equal(ctx.headFieldValue(5, 'titel'), 'Neu getippt', 'Eingabe im nächsten Feld bleibt');
  assert.equal(ctx._headPending(), true, 'Titel ist noch nicht gespeichert');
});

test('Titel-Kopf: gescheiterter Save bleibt offen — sichtbar, für Verlassen gemeldet, beim nächsten Speichern erneut', async () => {
  statusCalls.length = 0;
  const ctx = headCtx({ 5: { dachzeile: '', titel: '', lead: '' }, 6: { dachzeile: '', titel: '', lead: '' } });
  ctx.headInput({ pageId: 5 }, 'dachzeile', { value: 'Bleibt' });
  await withFetch(async () => { throw new TypeError('Failed to fetch'); }, () =>
    ctx.headSave({ pageId: 5 }, 'dachzeile', { value: 'Bleibt' }));
  // Feld nicht mehr fokussiert, Beitrag nicht aktiv: trotzdem offen und sichtbar.
  assert.equal(ctx._headPending(), true);
  assert.equal(ctx.headFieldShown({ pageId: 5 }, 'dachzeile'), true);
  // Ein anderer Kopf speichert erfolgreich → die offene Eingabe bleibt.
  await withFetch(jsonFetch({ headline: { titel: 'Anderer' } }), () =>
    ctx.headSave({ pageId: 6 }, 'titel', { value: 'Anderer' }));
  assert.equal(ctx.headFieldValue(5, 'dachzeile'), 'Bleibt');
  // Cmd+S bzw. Buchwechsel speichert alle offenen Köpfe.
  const sent = [];
  await withFetch(async (url, opts) => {
    sent.push([url, JSON.parse(opts.body)]);
    return jsonFetch({ headline: { dachzeile: 'Bleibt' } })();
  }, () => ctx._headSavePending());
  assert.deepEqual(sent, [['/headline/page/5', { dachzeile: 'Bleibt' }]]);
  assert.equal(ctx._headPending(), false);
  assert.equal(ctx.headFieldValue(5, 'dachzeile'), 'Bleibt');
});

test('Titel-Kopf: ohne Schreibrecht wird die offene Eingabe verworfen, nicht dauerhaft «ungespeichert»', async () => {
  const ctx = headCtx({ 5: { dachzeile: 'Server', titel: '', lead: '' } });
  ctx.headInput({ pageId: 5 }, 'dachzeile', { value: 'Getippt' });
  ctx._canEdit = () => false;   // Rolle inzwischen auf Leser herabgestuft
  const el = { value: 'Getippt', isConnected: true, style: {}, scrollHeight: 20 };
  const sent = [];
  await withFetch(async (url) => { sent.push(url); return jsonFetch({})(); }, () =>
    ctx.headSave({ pageId: 5 }, 'dachzeile', el));
  assert.deepEqual(sent, [], 'kein PUT ohne Schreibrecht');
  assert.equal(ctx._headPending(), false, 'sonst warnt beforeunload für immer');
  assert.equal(ctx.headFieldValue(5, 'dachzeile'), 'Server');
  assert.equal(el.value, 'Server', 'Feld zeigt wieder den Server-Stand');
});

test('Pfeil an der Abschnittsgrenze: Caret unter dem ersten Kindblock → ohne Zeilen-Rechtecke des Rests', () => {
  // Die Zeilen-Rechtecke des ganzen Rests sind bei einem langen Abschnitt
  // tausende — liegt ein ganzer Kindblock zwischen Caret und Rand, steht das
  // Ergebnis ohne sie fest.
  const el = document.createElement('div');
  el.innerHTML = '<p>Erster</p><p>Mitte</p><p>Letzter</p>';
  const [first, mid, last] = el.children;
  first.getBoundingClientRect = () => ({ top: 100, bottom: 120, height: 20 });
  last.getBoundingClientRect = () => ({ top: 160, bottom: 180, height: 20 });
  const caretIn = (node) => ({
    startContainer: node.firstChild, startOffset: 1,
    getClientRects: () => [{ top: 140, bottom: 160, height: 20 }],
    getBoundingClientRect: () => ({ top: 140, bottom: 160, height: 20 }),
  });
  let caret = caretIn(mid);
  const origSel = window.getSelection;
  const origRange = document.createRange;
  window.getSelection = () => ({ rangeCount: 1, isCollapsed: true, getRangeAt: () => caret });
  document.createRange = () => ({
    selectNodeContents() {}, setStart() {}, setEnd() {},
    toString: () => 'Text',
    getClientRects: () => { throw new Error('Rest-Rechtecke berechnet'); },
  });
  try {
    assert.equal(caretAtLineEdge(el, -1), false, 'Kindblock darüber → nicht in der ersten Zeile');
    assert.equal(caretAtLineEdge(el, 1), false, 'Kindblock darunter → nicht in der letzten Zeile');
    // Caret im ersten Kindblock: genaue Prüfung wie bisher.
    caret = caretIn(first);
    assert.throws(() => caretAtLineEdge(el, -1), /Rest-Rechtecke/);
  } finally {
    window.getSelection = origSel;
    document.createRange = origRange;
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

// Der freigehaltene Streifen hängt am <html> und wirkt auf jede Ansicht.
test('Freiraum für den Kapitelkopf: nur solange im aktiven Abschnitt getippt wird', () => {
  const root = document.documentElement;
  const room = () => root.style.scrollPaddingTop || '';
  const block = { pageId: 5 };
  const ctx = Object.assign(Object.create(bookEditorActivationMethods), {
    activePageId: null, blocks: [], _canEdit: () => true, $nextTick: () => {},
    _historyKeydown: () => false, _historyPushNow: () => {}, _historyOnDeactivate: () => {},
    _blockById: () => null, _activeBlockKeydown: () => false,
  });
  const out = { relatedTarget: null, currentTarget: { contains: () => false } };
  root.style.scrollPaddingTop = '';

  ctx.onBlockKeydown(block, key('Tab'));
  assert.equal(room(), '', 'Tab über einen nicht aktiven Abschnitt');

  ctx.activePageId = 5;
  ctx.onBlockKeydown(block, key('a'));
  assert.notEqual(room(), '', 'beim Tippen freigehalten');
  ctx._deactivateBlock();
  assert.equal(room(), '', 'Abschnitt verlassen (Esc, Karte zu)');

  ctx.activePageId = 5;
  ctx.onBlockKeydown(block, key('a'));
  ctx.activePageId = null;
  ctx.onBlockFocusout(block, out);
  assert.equal(room(), '', 'Fokus weg, obwohl der Abschnitt nicht mehr aktiv ist');
});

test('Titel-Kopf: späte Ladeantwort überschreibt einen inzwischen gespeicherten Kopf nicht', async () => {
  const ctx = headCtx({});
  ctx._loadToken = 1;
  let answer;
  const load = withFetch(() => new Promise((r) => { answer = r; }), () => ctx._loadHeads(9, 1));
  await withFetch(jsonFetch({ headline: { titel: 'Neu' } }), () => ctx.headSave({ pageId: 5 }, 'titel', { value: 'Neu' }));
  answer(await jsonFetch({ enabled: true, pages: { 5: { titel: 'Alt' }, 6: { titel: 'Sechs' } } })());
  await load;
  assert.equal(ctx.headValue(5, 'titel'), 'Neu');
  assert.equal(ctx.headValue(6, 'titel'), 'Sechs');
});

test('Titel-Kopf: Blur während des Wechsels verwirft die offene Eingabe nicht', async () => {
  const ctx = headCtx({ 5: { titel: '' } });
  ctx.headInput({ pageId: 5 }, 'titel', { value: 'Bleibt' });
  ctx._switching = true;
  ctx._canEdit = () => false;
  await ctx.headSave({ pageId: 5 }, 'titel', { value: 'Bleibt' });
  assert.equal(ctx.headFieldValue(5, 'titel'), 'Bleibt');
});
