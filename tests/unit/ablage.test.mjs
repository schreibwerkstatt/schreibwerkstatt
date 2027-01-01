// Ablage (docs/ablage.md): Server-Normalisierung (routes/stash.js), die von
// Server und Browser geteilten Regeln (public/js/ablage/ablage-text.js) und die
// Client-Helfer der Leiste (public/js/ablage/ablage-html.js, ablage-list.js).
//
// Grenzen, Inhaltsregel, Klartext und Struktur-Check stehen EINMAL im Browser-
// Modul; der Server lädt es über lib/ablage-text.js. Die Vorschau läuft per
// x-text, nie als HTML.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DOMParser as LinkedomParser } from 'linkedom';

// linkedom parst keine Fragmente — die Helfer reichen ganze Dokumente weiter.
globalThis.DOMParser ??= LinkedomParser;

const require = createRequire(import.meta.url);
const { STASH_MAX_HTML: SERVER_MAX } = require('../../db/book-stash.js');
const { _normalizePassage, _normalizeNote } = require('../../routes/stash.js');
const serverText = require('../../lib/ablage-text.js');
const {
  STASH_MAX_HTML, STASH_NOTE_MAX, stashText, stashPreview, stashCharCount, stashNeedsNotebook, passageHasContent, stashBodyText, stashParts,
} = await import('../../public/js/ablage/ablage-text.js');
const { pasteEventFor, passageFromRange } = await import('../../public/js/ablage/ablage-html.js');
const { EDITOR_CLIP_TYPE } = await import('../../public/js/editor/shared/paste.js');

test('Server und Browser teilen eine Fassung der Regeln (keine Kopie)', () => {
  assert.equal(SERVER_MAX, STASH_MAX_HTML);
  assert.equal(serverText.stashNeedsNotebook, stashNeedsNotebook);
  assert.equal(serverText.passageHasContent, passageHasContent);
});

test('normalizePassage: Sanitizer, ohne data-bid, leer und zu gross abgelehnt', async () => {
  const ok = await _normalizePassage('<p data-bid="x1">Satz <script>alert(1)</script><em>kursiv</em></p>');
  assert.ok(ok.html);
  assert.doesNotMatch(ok.html, /data-bid|<script|alert/);
  assert.match(ok.html, /<em>kursiv<\/em>/);

  assert.equal((await _normalizePassage('<p>&nbsp; </p>')).error_code, 'STASH_EMPTY');
  assert.equal((await _normalizePassage('<p>&#160;</p>')).error_code, 'STASH_EMPTY');
  assert.equal((await _normalizePassage(42)).error_code, 'INVALID_VALUE');
  const big = await _normalizePassage(`<p>${'a'.repeat(SERVER_MAX)}</p>`);
  assert.equal(big.error_code, 'STASH_TOO_LARGE');
  assert.equal(big.params.max, SERVER_MAX);
});

test('passageHasContent: Text oder sichtbare Struktur', () => {
  assert.equal(passageHasContent('<p>a</p>'), true);
  assert.equal(passageHasContent('<p> &nbsp;</p>'), false);
  assert.equal(passageHasContent('<hr>'), true);
  assert.equal(passageHasContent('<figure><img src="/x.png"></figure>'), true);
  assert.equal(passageHasContent(''), false);
});

test('normalizeNote: getrimmt, leer = null, zu lang abgelehnt', async () => {
  assert.deepEqual(_normalizeNote('  für Kapitel 7  '), { note: 'für Kapitel 7' });
  assert.deepEqual(_normalizeNote('   '), { note: null });
  assert.deepEqual(_normalizeNote(null), { note: null });
  assert.equal(_normalizeNote(3).error_code, 'INVALID_VALUE');
  const long = _normalizeNote('x'.repeat(STASH_NOTE_MAX + 1));
  assert.equal(long.error_code, 'STASH_NOTE_TOO_LONG');
  assert.equal(long.params.max, STASH_NOTE_MAX);
});

test('Klartext: ein Block je Zeile; Anriss gekürzt am Wortende; Zeichenzahl', () => {
  assert.equal(stashText('<p>Eins  zwei</p><p>drei</p>'), 'Eins zwei\ndrei');
  assert.equal(stashText('nur <b>Text</b>'), 'nur Text');
  assert.equal(stashText('<p>war <strong>gut</strong>. <a href="/x">Link</a>, <span class="cite">[1]</span></p>'), 'war gut. Link, [1]');
  assert.equal(stashText('<p>a&nbsp;b</p><ul><li>x</li><li>y</li></ul>'), 'a b\nx\ny');
  assert.equal(stashText('<pre class="mermaid">graph TD; A--&gt;B</pre>'), '');
  assert.equal(stashPreview('alpha beta gamma', 12), 'alpha beta …');
  assert.equal(stashPreview(''), '');
  assert.equal(stashCharCount(stashText('<p>ab</p><p>cd</p>')), 5);
});

test('stashParts: Bilder, Legenden und Anzahlen; die Legende steht nicht im Text', () => {
  const fig = (id, cap = '') => `<figure><img alt="A &amp; B" src="/content/page-image/${id}">${cap}</figure>`;
  const mixed = `<p>Vor</p>${fig(1, '<figcaption>Skizze</figcaption><p class="figure-credit">Foto: K</p>')}<p>Nach</p>`;
  assert.equal(stashBodyText(mixed), 'Vor\nNach');
  assert.deepEqual(stashParts(mixed), {
    images: [{ src: '/content/page-image/1', alt: 'A & B' }], image_count: 1, captions: 'Skizze, Foto: K', table_count: 0, diagram_count: 0,
  });
  const many = stashParts([1, 2, 3, 4, 5].map((i) => fig(i, i < 3 ? `<figcaption>L${i}</figcaption>` : '')).join(''));
  assert.deepEqual([many.images.length, many.image_count, many.captions], [3, 5, 'L1 / L2']);
  const foreign = stashParts('<p><img src="https://example.com/a.png"></p>');
  assert.deepEqual([foreign.images, foreign.image_count], [[], 1], 'fremde Adresse zählt, wird nicht geladen');
  const other = '<table><tbody><tr><td>x</td></tr></tbody></table><pre class="mermaid">graph TD</pre>';
  assert.deepEqual([stashParts(other).table_count, stashParts(other).diagram_count, stashBodyText(other)], [1, 1, 'x']);
  const t = Date.now();
  for (const s of ['<figure>', '<figure', '<img ']) { stashParts(s.repeat(200000 / s.length)); stashBodyText(s.repeat(200000 / s.length)); }
  assert.ok(Date.now() - t < 500, 'ungünstige Eingabe bleibt linear');
});

test('stashNeedsNotebook: Strukturblöcke ja, Fliesstext mit Auszeichnung nein', () => {
  assert.equal(stashNeedsNotebook('<p>Text <strong>fett</strong></p>'), false);
  assert.equal(stashNeedsNotebook('<figure><img src="/x.png"><figcaption>B</figcaption></figure>'), true);
  assert.equal(stashNeedsNotebook('<table><tr><td>1</td></tr></table>'), true);
  assert.equal(stashNeedsNotebook('<pre class="mermaid">graph TD</pre>'), true);
  assert.equal(stashNeedsNotebook('<ul class="todo"><li class="todo-item">x</li></ul>'), true);
  assert.equal(stashNeedsNotebook('<ul class="todo-x"><li>x</li></ul>'), false);
  assert.equal(stashNeedsNotebook('<pre>code</pre>'), false);
  assert.equal(stashNeedsNotebook(''), false);
});

// Der Struktur-Check ist parserfrei (läuft auf dem Server); er muss dasselbe
// sagen wie die Selektoren der Editor-Bausteine im DOM.
test('stashNeedsNotebook stimmt mit den Baustein-Selektoren überein', async () => {
  const { TODO_LIST_SEL } = await import('../../public/js/editor/shared/todo-html.js');
  const { TABLE_SEL } = await import('../../public/js/table/table-html.js');
  const { DIAGRAM_SEL } = await import('../../public/js/diagram/mermaid-html.js');
  const { MSG_THREAD_SEL } = await import('../../public/js/messages/msg-html.js');
  const { IMG_PLACEHOLDER_SEL } = await import('../../public/js/figure/img-placeholder-html.js');
  const sel = `figure, img, ${TABLE_SEL}, ${DIAGRAM_SEL}, ${TODO_LIST_SEL}, ${MSG_THREAD_SEL}, ${IMG_PLACEHOLDER_SEL}`;
  for (const html of [
    '<p>x</p>', '<figure><img src="/a.png"></figure>', '<p><img src="/a.png"></p>', '<table><tr><td>1</td></tr></table>',
    '<pre class="mermaid">g</pre>', '<pre class="code mermaid">g</pre>', '<pre>g</pre>',
    '<ul class="todo"><li>x</li></ul>', '<ul class="x todo"><li>x</li></ul>', '<ul><li>x</li></ul>', '<blockquote>z</blockquote>',
    '<div class="msg-thread"><p class="msg-out">x</p></div>', '<div class="poem"><p>x</p></div>', '<p class="img-placeholder">Hafen</p>',
  ]) {
    const doc = new LinkedomParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
    assert.equal(stashNeedsNotebook(html), !!doc.body.querySelector(sel), html);
  }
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

// Range über ganze oder halbe Zeilen: `cloneContents` liefert die Zeilen ohne
// ihre Hülle. Ohne sie landeten nackte <li> bzw. gewöhnliche Absätze im Text.
function rangeOver(html, sel, pick) {
  const doc = new LinkedomParser().parseFromString(`<!doctype html><html><body><div id="ed">${html}</div></body></html>`, 'text/html');
  const root = doc.querySelector(sel);
  return {
    collapsed: false,
    commonAncestorContainer: root,
    cloneContents: () => {
      const f = doc.createDocumentFragment();
      pick(root).forEach((n) => f.appendChild(n.cloneNode(true)));
      return f;
    },
    toString: () => pick(root).map((n) => n.textContent).join(''),
  };
}

test('passageFromRange: Zeilen einer Liste oder eines Verlaufs behalten ihre Hülle', () => {
  globalThis.document ??= new LinkedomParser().parseFromString('<!doctype html><html><body></body></html>', 'text/html');
  const two = (el) => [...el.children].slice(0, 2);
  const html = (src, sel, pick = two) => passageFromRange(rangeOver(src, sel, pick)).html;
  const li = '<li>a</li><li>b</li><li>c</li>';
  assert.equal(html(`<ul data-bid="x1">${li}</ul>`, 'ul'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(html(`<ol>${li}</ol>`, 'ol'), '<ol><li>a</li><li>b</li></ol>');
  const box = (t) => `<li class="todo-item"><input type="checkbox"><span class="todo-text">${t}</span></li>`;
  assert.match(html(`<ul class="todo">${box('a')}${box('b')}${box('c')}</ul>`, 'ul'), /^<ul class="todo"><li class="todo-item"><input/);
  assert.equal(
    html('<div class="msg-thread"><p class="msg-in">a</p><p class="msg-out">b</p><p class="msg-in">c</p></div>', '.msg-thread'),
    '<div class="msg-thread"><p class="msg-in">a</p><p class="msg-out">b</p></div>',
  );
  // Text innerhalb einer Zeile bleibt Text, Absätze bekommen keine Hülle.
  assert.equal(html('<ul><li>nur Text</li></ul>', 'li', (el) => [...el.childNodes]), 'nur Text');
  assert.equal(html('<p>a</p><p>b</p>', '#ed'), '<p>a</p><p>b</p>');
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

const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('ablageDelete: die Meldung bietet «Rückgängig» an, das genau diese Passage im selben Buch zurückholt', async () => {
  toasts.length = 0;
  const calls = [];
  onFetch = async (url, opts) => { calls.push([opts?.method, String(url), opts?.body]); return ok({ ok: true, ids: [7] }); };
  const list = { ...ablageListState(), ...ablageListMethods, ablageEntries: [{ id: 7 }, { id: 8 }] };
  await list.ablageDelete({ id: 7 });
  assert.deepEqual(list.ablageEntries.map((e) => e.id), [8]);
  assert.equal(toasts[0].action?.label, 'common.undo');
  await toasts[0].action.run();
  const [del, restore] = calls;
  assert.equal(del[0], 'DELETE');
  assert.equal(restore[1], del[1].replace(/\/7$/, '/restore'));
  assert.deepEqual(JSON.parse(restore[2]), { ids: [7] });
  assert.equal(toasts.length, 2);
});

test('Filter ohne Rest: bei aktiver Suche ist nur von den Treffern die Rede', () => {
  const list = { ...ablageListState(), ...ablageListMethods };
  assert.equal(list.ablageAllInsertedKey(), 'ablage.allInserted');
  list.ablageQuery = 'regen';
  assert.equal(list.ablageAllInsertedKey(), 'ablage.allInsertedHits');
});

test('Ganzer Text: eine gekürzte Passage wird beim Aufklappen einmal geholt, eine kurze nie', async () => {
  const long = 'Wort '.repeat(100).trim();
  let gets = 0;
  onFetch = async () => { gets++; return ok({ id: 7, html: `<p>${long}</p><p>Ende</p>` }); };
  const list = { ...ablageListState(), ...ablageListMethods };
  const entry = { id: 7, preview: stashPreview(long), chars: long.length + 5 };
  assert.equal(list.ablageCut(entry), true);
  assert.equal(list.ablageText(entry), entry.preview);
  await list.ablageToggleText(entry);
  assert.equal(list.ablageText(entry), `${long}\nEnde`);
  await list.ablageToggleText(entry);
  assert.equal(list.ablageText(entry), entry.preview, 'zugeklappt wieder der Anriss');
  await list.ablageToggleText(entry);
  assert.equal(gets, 1);

  const short = { id: 8, preview: 'Kurz', chars: 4 };
  assert.equal(list.ablageCut(short), false);
  await list.ablageToggleText(short);
  assert.equal(list.ablageText(short), 'Kurz');
  assert.equal(gets, 1);
});

test('Ganzer Text: scheitert das Laden, bleibt der Anriss zu und die Meldung sagt es', async () => {
  toasts.length = 0;
  onFetch = async () => { throw new TypeError('Failed to fetch'); };
  const list = { ...ablageListState(), ...ablageListMethods };
  const entry = { id: 7, preview: 'Anfang …', chars: 900 };
  await list.ablageToggleText(entry);
  assert.ok(!list.ablageOpen[7]);
  assert.equal(toasts[0].message, 'ablage.error.text');
});

test('Eingefügte: Filter blendet sie aus, «Eingefügte löschen» nimmt nur sie', async () => {
  toasts.length = 0;
  let body = null;
  onFetch = async (_url, opts) => { body = JSON.parse(opts.body); return ok({ ids: [1, 3] }); };
  const at = '2026-01-01T00:00:00.000Z';
  const list = { ...ablageListState(), ...ablageListMethods, ablageEntries: [{ id: 1, inserted_at: at }, { id: 2, inserted_at: null }, { id: 3, inserted_at: at }] };
  assert.equal(list.ablageShownEntries().length, 3);
  list.ablageNotInserted = true;
  assert.deepEqual(list.ablageShownEntries().map((e) => e.id), [2]);
  await list.ablageDeleteInserted();
  assert.deepEqual(body, { ids: [1, 3] });
  assert.deepEqual(list.ablageEntries.map((e) => e.id), [2]);
  assert.ok(toasts[0].action);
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
    startContainer: el.firstChild.firstChild,
    endContainer: el.firstChild.firstChild,
    cloneContents: () => fakeDoc.createTextNode('Satz'),
    cloneRange() { return this; },
    toString: () => text,
  };
  fakeWin.getSelection = () => ({ rangeCount: 1, getRangeAt: () => range, removeAllRanges() {}, addRange() {} });
  fakeDoc.getSelection = () => fakeWin.getSelection();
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
  return { ed, el, range, setText: (t) => { text = t; }, deletes: () => deletes };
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

// Markierung ohne Text (Trennlinie, Bild), die während des Requests verschwindet:
// `toString()` ist vorher wie nachher leer. Ein Löschen träfe den Nachbarabsatz.
test('Bucheditor: markierte Struktur während des Requests entfernt → nichts gelöscht', async () => {
  toasts.length = 0;
  const f = bookEditorFixture();
  f.setText('');
  let gone = false;
  f.range.cloneContents = () => {
    const frag = fakeDoc.createDocumentFragment();
    if (!gone) frag.appendChild(fakeDoc.createElement('hr'));
    return frag;
  };
  onFetch = async () => { gone = true; f.range.collapsed = true; return { ok: true, json: async () => ({ id: 1 }) }; };
  await f.ed.moveSelectionToStash();
  assert.equal(f.deletes(), 0, 'nichts gelöscht');
  assert.deepEqual(toasts.map((t) => t.message), ['ablage.movedKept']);
  f.el.remove();
});

test('Suche: ein gescheiterter Abruf zeigt die Fehlermeldung, ein stiller Abgleich nicht', async () => {
  globalThis.Alpine = fakeWin.Alpine = { store: () => ({ selectedBookId: 1 }) };
  const list = { ...ablageListState(), ...ablageListMethods, ablageEntries: [{ id: 1 }], ablageLoadedFor: 1 };
  onFetch = async () => { throw new TypeError('Failed to fetch'); };
  await list.ablageLoad({ quiet: true });
  assert.equal(list.ablageError, '', 'Abgleich im Hintergrund bleibt still');
  list.ablageQuery = 'wolf';
  await list.ablageSearch();
  assert.equal(list.ablageError, 'ablage.error.load');
  onFetch = async () => ({ ok: true, json: async () => ({ entries: [] }) });
  await list.ablageSearch();
  assert.equal(list.ablageError, '');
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

// ── Übergabe Text ↔ Leiste (public/js/ablage/ablage-transfer.js) ─────────────
const { passageFromTransfer, plainToPassage, carriesPassage } = await import('../../public/js/ablage/ablage-transfer.js');
const transfer = (data) => ({ types: Object.keys(data), getData: (t) => data[t] || '' });

test('passageFromTransfer: fremdes HTML gefiltert, Klartext escaped, Leeres null', () => {
  const html = passageFromTransfer(transfer({ 'text/html': '<!--StartFragment--><p style="color:red" onclick="x()">Wort <b>fett</b></p><script>1</script>', 'text/plain': 'Wort fett' }));
  assert.match(html, /<p>Wort <(b|strong)>fett<\/(b|strong)><\/p>/);
  assert.doesNotMatch(html, /style|onclick|script|<!--/);
  assert.equal(passageFromTransfer(transfer({ 'text/plain': 'a < b' })), 'a &lt; b');
  assert.equal(passageFromTransfer(transfer({ 'text/plain': ' \n' })), null);
  assert.equal(passageFromTransfer(transfer({})), null);
});

test('plainToPassage: eine Zeile Fliesstext, mehrere Absätze', () => {
  assert.equal(plainToPassage('Eins'), 'Eins');
  assert.equal(plainToPassage('Eins\r\n\r\nZwei'), '<p>Eins</p><p>Zwei</p>');
});

test('carriesPassage: Text ja, reine Datei nein', () => {
  assert.equal(carriesPassage({ types: ['text/plain'] }), true);
  assert.equal(carriesPassage({ types: ['Files'] }), false);
});

test('passageAsBlocks: loser Text wird ein Absatz, Blöcke bleiben', async () => {
  const { passageAsBlocks } = await import('../../public/js/ablage/passage-append.js');
  assert.equal(passageAsBlocks('halber <em>Satz</em> hier'), '<p>halber <em>Satz</em> hier</p>');
  assert.equal(passageAsBlocks('<p>a</p>\n<ul><li>b</li></ul>'), '<p>a</p><ul><li>b</li></ul>');
  assert.equal(passageAsBlocks('Anfang<p>Mitte</p>Ende'), '<p>Anfang</p><p>Mitte</p><p>Ende</p>');
});

test('passageFromView: Vergleich ergibt den alten Stand, Quellenziffern fallen weg', async () => {
  const { passageFromView } = await import('../../public/js/ablage/ablage-html.js');
  const html = passageFromView('<p>Das <del class="diff-del">alte</del><ins class="diff-add">neue</ins> Haus<sup class="chat-cite">1</sup>.</p>');
  assert.match(html, /<p>Das alte Haus\.<\/p>/);
  assert.equal(passageFromView('<p><ins class="diff-add">nur neu</ins></p>'), null);
  assert.equal(passageFromView(''), null);
});

test('fieldSelection: nur markierter Text aus Textfeldern, nie Passwort oder Suche', async () => {
  const { fieldSelection } = await import('../../public/js/ablage/stash-hotkey.js');
  const el = (o) => ({ tagName: 'INPUT', type: 'text', value: 'Alpha Beta', selectionStart: 6, selectionEnd: 10, classList: { contains: () => false }, ...o });
  assert.equal(fieldSelection(el({})), 'Beta');
  assert.equal(fieldSelection(el({ tagName: 'TEXTAREA', type: 'textarea' })), 'Beta');
  assert.equal(fieldSelection(el({ selectionStart: 10 })), '');
  assert.equal(fieldSelection(el({ type: 'password' })), '');
  assert.equal(fieldSelection(el({ classList: { contains: (c) => c === 'filter-search-input' } })), '');
  assert.equal(fieldSelection({ tagName: 'DIV' }), '');
});
