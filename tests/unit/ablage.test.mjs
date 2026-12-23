// Ablage (docs/ablage.md): Server-Normalisierung (routes/stash.js) und die
// Client-Helfer der Leiste (public/js/ablage/ablage-html.js).
//
// Die Grösse je Passage steht zweimal — Server (db/book-stash.js) und Client
// (Vorab-Prüfung): beide müssen gleich sein, sonst lehnt der Server ab, was der
// Client für gültig hält. Die Vorschau läuft per x-text, nie als HTML.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DOMParser as LinkedomParser } from 'linkedom';

// linkedom parst keine Fragmente — die Helfer reichen ganze Dokumente weiter.
globalThis.DOMParser ??= LinkedomParser;

const require = createRequire(import.meta.url);
const { STASH_MAX_HTML: SERVER_MAX } = require('../../db/book-stash.js');
const { _normalizePassage } = require('../../routes/stash.js');
const {
  STASH_MAX_HTML, stashPreviewText, stashCharCount, stashNeedsNotebook, pasteEventFor,
} = await import('../../public/js/ablage/ablage-html.js');
const { EDITOR_CLIP_TYPE } = await import('../../public/js/editor/shared/paste.js');

test('Grösse je Passage: Server und Client gleich', () => {
  assert.equal(STASH_MAX_HTML, SERVER_MAX);
});

test('normalizePassage: Sanitizer, ohne data-bid, leer und zu gross abgelehnt', () => {
  const ok = _normalizePassage('<p data-bid="x1">Satz <script>alert(1)</script><em>kursiv</em></p>');
  assert.ok(ok.html);
  assert.doesNotMatch(ok.html, /data-bid|<script|alert/);
  assert.match(ok.html, /<em>kursiv<\/em>/);

  assert.equal(_normalizePassage('<p>&nbsp; </p>').error_code, 'STASH_EMPTY');
  assert.equal(_normalizePassage(42).error_code, 'INVALID_VALUE');
  const big = _normalizePassage(`<p>${'a'.repeat(SERVER_MAX)}</p>`);
  assert.equal(big.error_code, 'STASH_TOO_LARGE');
  assert.equal(big.params.max, SERVER_MAX);
});

test('Vorschau: ein Block je Zeile, gekürzt am Wortende, Zeichenzahl', () => {
  assert.equal(stashPreviewText('<p>Eins  zwei</p><p>drei</p>'), 'Eins zwei\ndrei');
  assert.equal(stashPreviewText('nur <b>Text</b>'), 'nur Text');
  assert.equal(stashPreviewText('<p>alpha beta gamma</p>', 12), 'alpha beta …');
  assert.equal(stashPreviewText(''), '');
  assert.equal(stashCharCount('<p>ab</p><p>cd</p>'), 4);
});

test('stashNeedsNotebook: Strukturblöcke ja, Fliesstext mit Auszeichnung nein', () => {
  assert.equal(stashNeedsNotebook('<p>Text <strong>fett</strong></p>'), false);
  assert.equal(stashNeedsNotebook('<figure><img src="/x.png"><figcaption>B</figcaption></figure>'), true);
  assert.equal(stashNeedsNotebook('<table><tr><td>1</td></tr></table>'), true);
  assert.equal(stashNeedsNotebook(''), false);
});

test('pasteEventFor: Editor-Typ, HTML und voller Klartext', () => {
  const html = `<p>${'Wort '.repeat(100)}</p><p>Ende</p>`;
  const e = pasteEventFor(html);
  assert.equal(e.clipboardData.getData(EDITOR_CLIP_TYPE), html);
  assert.equal(e.clipboardData.getData('text/html'), html);
  assert.ok(e.clipboardData.getData('text/plain').endsWith('\nEnde'), 'Klartext ungekürzt');
  assert.deepEqual([...e.clipboardData.files], []);
  assert.equal(typeof e.preventDefault, 'function');
});

// ── Client-Pfade der Leiste und des Bucheditors (ohne Browser) ────────────────
// Fake-`window` mit Toast-Senke und Fetch-Stub; tRaw liefert ohne geladene
// Locale den Key zurück, die Assertions prüfen darum Keys.
const { parseHTML } = await import('linkedom');
const { document: fakeDoc } = parseHTML('<!doctype html><html><body></body></html>');
const toasts = [];
let fetchCalls = 0;
let onFetch = async () => ({ ok: true, json: async () => ({ id: 1 }) });
const fakeWin = Object.assign(new EventTarget(), {
  __app: {
    _showJobToast: (t) => toasts.push(t),
    appConfirm: async () => true,
    t: (k) => k,
  },
  getSelection: () => ({ rangeCount: 0, removeAllRanges() {}, addRange() {} }),
});
globalThis.window = fakeWin;
globalThis.document ??= fakeDoc;
globalThis.fetch = (...a) => { fetchCalls++; return onFetch(...a); };

const { stashErrorMessage, postStash, ablageListMethods, ablageListState } = await import('../../public/js/ablage/ablage-list.js');
const { bookEditorStashMethods } = await import('../../public/js/cards/book-editor/stash.js');

test('stashErrorMessage: Server-Code vor Aktions-Fallback; Löschen hat eigenen Satz', () => {
  const net = Object.assign(new TypeError('Failed to fetch'), { status: 0 });
  assert.equal(stashErrorMessage(net), 'ablage.error.save');
  assert.equal(stashErrorMessage(net, 'ablage.error.delete'), 'ablage.error.delete');
});

test('ablageDelete: Netzfehler meldet ablage.error.delete, nicht den Ablegen-Satz', async () => {
  toasts.length = 0;
  onFetch = async () => { throw new TypeError('Failed to fetch'); };
  const list = { ...ablageListState(), ...ablageListMethods, ablageEntries: [{ id: 7 }] };
  await list.ablageDelete({ id: 7 });
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].message, 'ablage.error.delete');
  assert.equal(toasts[0].severity, 'err');
  assert.equal(list.ablageEntries.length, 1, 'Eintrag bleibt bei Fehler stehen');
  assert.equal(list.ablageBusyId, null);
});

test('postStash: zu grosse Passage scheitert vorab mit dem 413-Fehler des Servers', async () => {
  const before = fetchCalls;
  await assert.rejects(postStash(1, { html: 'a'.repeat(STASH_MAX_HTML + 1) }), (e) => {
    assert.equal(e.status, 413);
    assert.equal(e.body.error_code, 'STASH_TOO_LARGE');
    assert.equal(e.body.params.max, STASH_MAX_HTML);
    return true;
  });
  assert.equal(fetchCalls, before, 'kein Request');
});

// Bucheditor: Markierung ablegen. Ändert sich der Text während des POST, bleibt
// er stehen (Toast ablage.movedKept), sonst wird er entfernt (ablage.moved).
function bookEditorFixture() {
  const el = fakeDoc.createElement('div');
  el.innerHTML = '<p>Satz bleibt.</p>';
  fakeDoc.body.appendChild(el);
  let text = 'Satz';
  const range = {
    collapsed: false,
    commonAncestorContainer: el.firstChild,
    cloneContents: () => fakeDoc.createTextNode('Satz'),
    cloneRange() { return this; },
    toString: () => text,
  };
  fakeWin.getSelection = () => ({ rangeCount: 1, getRangeAt: () => range, removeAllRanges() {}, addRange() {} });
  el.focus = () => {};
  const block = { id: 5, html: el.innerHTML };
  let deletes = 0;
  fakeDoc.execCommand = (cmd) => { if (cmd === 'delete') deletes++; return true; };
  globalThis.Alpine = { store: () => ({ selectedBookId: 1 }) };
  const ed = {
    ...bookEditorStashMethods,
    activePageId: 5,
    _stashBusy: false,
    canMoveToStash: () => true,
    _blockById: () => block,
    _blockEl: () => el,
    _historyPushNow() {},
    _markBlockDirty() {},
  };
  return { ed, el, setText: (t) => { text = t; }, deletes: () => deletes };
}

test('Bucheditor: unveränderte Markierung wird nach dem Ablegen entfernt', async () => {
  toasts.length = 0;
  const f = bookEditorFixture();
  onFetch = async () => ({ ok: true, json: async () => ({ id: 1 }) });
  await f.ed.moveSelectionToStash();
  assert.equal(f.deletes(), 1);
  assert.deepEqual(toasts.map((t) => [t.message, t.severity]), [['ablage.moved', 'ok']]);
  f.el.remove();
});

test('Bucheditor: während des Requests getippt → Text bleibt stehen (ablage.movedKept)', async () => {
  toasts.length = 0;
  const f = bookEditorFixture();
  onFetch = async () => { f.setText('Satz geändert'); return { ok: true, json: async () => ({ id: 1 }) }; };
  await f.ed.moveSelectionToStash();
  assert.equal(f.deletes(), 0, 'nichts gelöscht');
  assert.deepEqual(toasts.map((t) => [t.message, t.severity]), [['ablage.movedKept', 'warn']]);
  assert.equal(f.ed._stashBusy, false);
  f.el.remove();
});

test('Bucheditor: während des Requests Abschnitt gewechselt → Text bleibt stehen', async () => {
  toasts.length = 0;
  const f = bookEditorFixture();
  onFetch = async () => { f.ed.activePageId = 6; return { ok: true, json: async () => ({ id: 1 }) }; };
  await f.ed.moveSelectionToStash();
  assert.equal(f.deletes(), 0);
  assert.deepEqual(toasts.map((t) => [t.message, t.severity]), [['ablage.movedKept', 'warn']]);
  f.el.remove();
});
