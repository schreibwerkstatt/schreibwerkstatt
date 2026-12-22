// Notebook-Editor, Toolbar/Slash/Panels: Struktur- und Undo-Zusagen, die ohne
// gebootete App prüfbar sind.
//
//   cite.js        Blockzitat nie in Gedicht/Verlauf (der PDF-Walker liest dort
//                  nur `<p>`-Kinder, ein `<blockquote>` darin fiele weg);
//                  gesicherte Range/Chip beim Übernehmen erneut geprüft.
//   slash.js       leerer Block in Gedicht/Verlauf: Listen, Checklisten,
//                  Zitate und fremde Wrapper landen ausserhalb, gleichartiger
//                  Wrapper ist ein No-Op; Listen im Zitat bleiben erlaubt.
//                  `/bild` geht über image.js (focusActive-Prüfung dort).
//   panel-methods  `max-height` nie über das Band; Scroll im Panel schliesst
//                  es nicht.
//   diagram.js     ein später Render schreibt nicht in den nächsten Dialog;
//                  Fehlermeldung mit übersetztem Vorspann.
//   Undo           Link, Beleg, Bild, Diagramm, Tabelle: Vorher-Stand wird vor
//                  der Mutation eingefroren (historyStep).
//
// Setup: linkedom + schlanke Range/Selection-Attrappen (linkedom kennt weder
// `Range#collapse` noch eine Selection).

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
window.innerWidth = 1000;
window.innerHeight = 800;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;
globalThis.Alpine = { store: () => ({ uiLocale: 'de' }) };

const fakeSel = {
  ranges: [],
  get rangeCount() { return this.ranges.length; },
  removeAllRanges() { this.ranges = []; },
  addRange(r) { this.ranges.push(r); },
  getRangeAt(i) { return this.ranges[i]; },
  toString() { return ''; },
};
document.getSelection = () => fakeSel;

// Range-Attrappe: Start = Ende (kollabiert) bzw. ein umschlossener Knoten.
function fakeRange() {
  return {
    startContainer: null, startOffset: 0, endContainer: null, endOffset: 0, collapsed: true,
    commonAncestorContainer: null,
    setStart(n, o) { this.startContainer = n; this.startOffset = o; this.endContainer = n; this.endOffset = o; this.commonAncestorContainer = n; },
    setStartBefore(n) { this.setStart(n.parentNode, Array.from(n.parentNode.childNodes).indexOf(n)); },
    setStartAfter(n) { this.setStart(n.parentNode, Array.from(n.parentNode.childNodes).indexOf(n) + 1); },
    selectNode(n) { this.setStartBefore(n); this.endOffset = this.startOffset + 1; this.collapsed = false; },
    selectNodeContents(n) { this.setStart(n, 0); this.endOffset = n.childNodes.length; },
    collapse() { this.collapsed = true; },
    cloneRange() { return Object.assign(fakeRange(), this); },
    insertNode(node) {
      const c = this.startContainer;
      if (c.nodeType === 3) c.parentNode.insertBefore(node, c.nextSibling);
      else c.insertBefore(node, c.childNodes[this.startOffset] || null);
    },
    deleteContents() {},
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; },
  };
}
document.createRange = fakeRange;
document.execCommand = () => true;

const { toolbarCardMethods } = await import('../../public/js/editor/notebook/toolbar.js');
const { SLASH_ITEMS } = await import('../../public/js/editor/notebook/toolbar/_shared.js');
const citeMod = await import('../../public/js/editor/notebook/toolbar/cite.js');

// Push-Spy: hält den Editor-Inhalt im Moment jedes Undo-Pushs fest.
const pushes = [];
window.__app = {
  focusActive: false,
  editMode: false, // _endDialog setzt dann keinen Caret
  t: (k) => k,
  _markEditDirty() { this.dirty = (this.dirty || 0) + 1; },
  _historyPushNow() { pushes.push(document.querySelector('#editor-card .page-content-view--editing')?.innerHTML); },
  appConfirm: async () => true,
  _showJobToast(o) { this.toasts = [...(this.toasts || []), o]; },
};

function mount(html) {
  document.body.replaceChildren();
  const host = document.createElement('div');
  host.id = 'editor-card';
  const editEl = document.createElement('div');
  editEl.className = 'page-content-view page-content-view--editing';
  editEl.focus = () => {};
  editEl.innerHTML = html;
  host.appendChild(editEl);
  document.body.appendChild(host);
  pushes.length = 0;
  fakeSel.ranges = [];
  return editEl;
}

const ctx = (extra = {}) => ({
  ...toolbarCardMethods,
  $refs: {},
  $nextTick: (fn) => fn(),
  _lastEditRange: null,
  ...extra,
});

function slash(block) {
  return ctx({ _slashBlock: block, slashShow: true, slashQuery: '', slashIdx: 0, _slashLabels: null, _slashFilterCache: null });
}
const item = (key) => SLASH_ITEMS.find((i) => i.key === key);

// ── Befund 1: Blockzitat nie in Gedicht/Verlauf ─────────────────────────────

test('citeBlockTarget: Zeile in Verlauf/Gedicht ist kein Zitatabsatz, normaler Absatz schon', () => {
  const editEl = mount('<div class="msg-thread"><p class="msg-in">Hallo</p></div>'
    + '<div class="poem"><p>Vers</p></div><p>Absatz</p><blockquote><p>Zitat</p></blockquote>');
  const { citeBlockTarget } = citeMod;
  assert.equal(typeof citeBlockTarget, 'function', 'gemeinsamer Helfer exportiert');
  assert.ok(!(citeBlockTarget(editEl.querySelector('.msg-thread p').firstChild, editEl)), 'Verlaufszeile');
  assert.ok(!(citeBlockTarget(editEl.querySelector('.poem p').firstChild, editEl)), 'Vers');
  assert.equal(citeBlockTarget(editEl.querySelector(':scope > p').firstChild, editEl)?.block?.tagName, 'P', 'Absatz');
  assert.equal(citeBlockTarget(editEl.querySelector('blockquote p').firstChild, editEl)?.bq?.tagName, 'BLOCKQUOTE', 'bestehendes Zitat');
});

test('_commitCite «Blockzitat» in einer Verlaufszeile fällt aufs Kurzzitat zurück', () => {
  const editEl = mount('<div class="msg-thread"><p class="msg-in">Hallo</p></div>');
  const line = editEl.querySelector('p');
  const r = fakeRange();
  r.setStart(line.firstChild, 5);
  // citeBlockOk aus einem älteren Öffnen: der Commit prüft selbst nach.
  const c = ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'block', citeBlockOk: true, citeLoc: '' });
  c._commitCite({ id: 7, title: 'Der Process', year: '1925', authors: [{ family: 'Kafka' }] });
  assert.ok(!(editEl.querySelector('blockquote')), 'kein <blockquote> im Verlauf');
  assert.ok(editEl.querySelector('div.msg-thread > p.msg-in span.cite'), 'Chip in der Zeile');
});

// ── Befund 2: Slash im leeren Block von Gedicht/Verlauf ─────────────────────

for (const [key, sel] of [['list', 'ul'], ['olist', 'ol'], ['todo', 'ul.todo'], ['blockquote', 'blockquote'], ['poem', 'div.poem']]) {
  test(`Slash «${key}» in leerer Verlaufszeile landet ausserhalb des Verlaufs`, () => {
    const editEl = mount('<div class="msg-thread"><p class="msg-in">A</p><p class="msg-in"><br></p><p class="msg-out">B</p></div>');
    const block = editEl.querySelectorAll('p')[1];
    slash(block)._applySlashItem(item(key));
    assert.ok(!(editEl.querySelector(`div.msg-thread ${sel}`)), `kein ${sel} im Verlauf`);
    assert.ok(editEl.querySelector(`:scope > ${sel}`), `${sel} auf der Wurzel`);
    assert.equal(editEl.querySelectorAll('div.msg-thread > p').length, 2, 'die übrigen Zeilen bleiben');
  });
}

test('Slash «Nachrichtenverlauf» in leerer Verlaufszeile ist ein No-Op', () => {
  const editEl = mount('<div class="msg-thread"><p class="msg-in">A</p><p class="msg-in"><br></p></div>');
  const before = editEl.innerHTML;
  slash(editEl.querySelectorAll('p')[1])._applySlashItem(item('msgthread'));
  assert.ok(!(editEl.querySelector('div.msg-thread div.msg-thread')));
  assert.equal(editEl.innerHTML, before);
});

test('Slash «Gedicht» in leerer Gedichtzeile ist ein No-Op', () => {
  const editEl = mount('<div class="poem"><p>Vers</p><p><br></p></div>');
  const before = editEl.innerHTML;
  slash(editEl.querySelectorAll('p')[1])._applySlashItem(item('poem'));
  assert.ok(!(editEl.querySelector('div.poem div.poem')));
  assert.equal(editEl.innerHTML, before);
});

test('Slash «Liste» in leerer Gedichtzeile: Liste hinter dem Gedicht', () => {
  const editEl = mount('<div class="poem"><p>Vers</p><p><br></p></div>');
  slash(editEl.querySelectorAll('p')[1])._applySlashItem(item('list'));
  assert.ok(!(editEl.querySelector('div.poem ul')));
  assert.deepEqual(Array.from(editEl.children).map((e) => e.tagName), ['DIV', 'UL']);
});

test('Slash «Gedicht»/«Verlauf» in leerer Zitatzeile teilt das Zitat (wie Absatz/Überschrift)', () => {
  const editEl = mount('<blockquote><p>A</p><p><br></p><p>B</p></blockquote>');
  slash(editEl.querySelectorAll('p')[1])._applySlashItem(item('poem'));
  assert.ok(!(editEl.querySelector('blockquote div.poem')));
  assert.deepEqual(Array.from(editEl.children).map((e) => e.tagName), ['BLOCKQUOTE', 'DIV', 'BLOCKQUOTE']);
});

test('Slash «Liste» in leerer Zitatzeile bleibt im Zitat (User-Entscheid)', () => {
  const editEl = mount('<blockquote><p>A</p><p><br></p></blockquote>');
  slash(editEl.querySelectorAll('p')[1])._applySlashItem(item('list'));
  assert.ok(editEl.querySelector('blockquote > ul > li'), 'Liste im Zitat');
});

// ── Befund 4: /bild über image.js ───────────────────────────────────────────

test('Slash «Bild» geht über insertImageAtCaret mit dem Trigger-Block als Ziel', () => {
  const editEl = mount('<p>A</p><p><br></p>');
  const block = editEl.querySelectorAll('p')[1];
  const calls = [];
  const c = slash(block);
  c.insertImageAtCaret = (target) => { calls.push(target); };
  c._applySlashItem(item('bild'));
  assert.equal(calls.length, 1, 'Einfügeweg der Seiten-Toolbar benutzt');
  assert.ok(calls[0].replace === block, 'Trigger-Block als Ziel');
});

// ── Befund 3: Panel-Höhe und Scroll im Panel ────────────────────────────────

function linkPanelCtx(editEl, rectTop) {
  const r = fakeRange();
  r.setStart(editEl.querySelector('p').firstChild, 0);
  r.getBoundingClientRect = () => ({ top: rectTop, bottom: rectTop + 20, left: 100, right: 110, width: 10, height: 20 });
  const panel = document.createElement('div');
  panel.appendChild(document.createElement('ul'));
  document.body.appendChild(panel);
  return ctx({ linkShow: true, _linkRange: r, linkMaxH: 360, linkX: 0, linkY: 0, $refs: { linkPanel: panel } });
}

test('Caret-Panel: Anker weit unter dem Band → max-height bleibt im Band', () => {
  const editEl = mount('<p>Text</p>');
  const c = linkPanelCtx(editEl, 5000);
  c._positionCaretPanel('link', { opening: true });
  assert.ok(c.linkMaxH <= 800 - 2 * 12, `linkMaxH ${c.linkMaxH} ≤ Bandhöhe`);
});

test('Caret-Panel: Scroll in der eigenen Liste schliesst das Panel nicht', () => {
  const editEl = mount('<p>Text</p>');
  const c = linkPanelCtx(editEl, 5000);
  c._closeLink = () => { c.linkShow = false; };
  c._repositionCaretPanels({ target: c.$refs.linkPanel.firstChild });
  assert.equal(c.linkShow, true, 'Panel bleibt offen');
  // Ein Scroll im Editor (Anker aus dem Band) schliesst weiterhin.
  c._repositionCaretPanels({ target: editEl });
  assert.equal(c.linkShow, false);
});

// ── Befund 5 + 8: Diagramm-Vorschau ─────────────────────────────────────────

test('Diagramm: Schliessen verwirft einen noch laufenden Render', async () => {
  mount('<p>x</p>');
  const host = document.createElement('div');
  let fail;
  const c = ctx({ $refs: { diagramPreview: host }, diagramSource: 'flowchart TD\n  A --> B', _diagramPreviewRun: 0, diagramError: '',
    _diagramSvg: () => new Promise((_, rej) => { fail = rej; }) });
  const p = c._renderDiagramPreview();
  c.onDiagramDialogClose();
  fail(new Error('Parse error on line 2'));
  await p;
  assert.equal(c.diagramError, '', 'kein Fehlertext im geschlossenen/nächsten Dialog');
  assert.equal(host.childNodes.length, 0);
});

test('Diagramm: Öffnen leert die Vorschau des vorigen Dialogs', () => {
  mount('<p>x</p>');
  const host = document.createElement('div');
  host.appendChild(document.createElement('svg'));
  const dlg = { open: false, showModal() { this.open = true; } };
  const c = ctx({ $refs: { diagramPreview: host, diagramDlg: dlg } });
  c.openDiagramDialog(null);
  assert.equal(host.childNodes.length, 0);
});

test('Diagramm: Fehlermeldung trägt den übersetzten Vorspann', async () => {
  mount('<p>x</p>');
  const host = document.createElement('div');
  const c = ctx({ $refs: { diagramPreview: host }, diagramSource: 'flowchart TD\n  A --> B', _diagramPreviewRun: 0,
    _diagramSvg: async () => { throw new Error('Parse error on line 2\n...'); } });
  await c._renderDiagramPreview();
  assert.ok(String(c.diagramError).startsWith('editor.diagram.invalid'), c.diagramError);
  assert.ok(String(c.diagramError).includes('Parse error on line 2'), 'Originalmeldung bleibt');
});

// ── Befund 6: eigener Undo-Schritt vor der Mutation ─────────────────────────

function assertStepBefore(before, label) {
  assert.ok(pushes.length >= 1, `${label}: Undo-Push`);
  assert.equal(pushes[0], before, `${label}: Vorher-Stand eingefroren`);
}

test('Undo: Link setzen (Selektion) und entfernen', () => {
  let editEl = mount('<p>Hallo Welt</p>');
  const before = editEl.innerHTML;
  const r = fakeRange();
  r.selectNodeContents(editEl.querySelector('p'));
  r.collapsed = false;
  document.execCommand = (cmd) => { if (cmd === 'createLink') editEl.querySelector('p').innerHTML = '<a href="https://x.ch">Hallo Welt</a>'; return true; };
  ctx({ _linkRange: r, linkUrl: 'x.ch' })._commitLink();
  assertStepBefore(before, 'Link setzen');

  editEl = mount('<p><a href="https://x.ch">Hallo</a></p>');
  const before2 = editEl.innerHTML;
  const r2 = fakeRange();
  r2.selectNode(editEl.querySelector('a'));
  document.execCommand = (cmd) => { if (cmd === 'unlink') editEl.querySelector('p').innerHTML = 'Hallo'; return true; };
  ctx({ _linkRange: r2 })._removeLink();
  assertStepBefore(before2, 'Link entfernen');
  document.execCommand = () => true;
});

test('Undo + Dirty: Link am kollabierten Caret', () => {
  const editEl = mount('<p>Hallo</p>');
  const before = editEl.innerHTML;
  const r = fakeRange();
  r.setStart(editEl.querySelector('p').firstChild, 5);
  window.__app.dirty = 0;
  ctx({ _linkRange: r, linkUrl: 'x.ch' })._commitLink();
  assert.ok(editEl.querySelector('a[href="https://x.ch"]'), 'Link eingefügt');
  assertStepBefore(before, 'Link am Caret');
  assert.ok(window.__app.dirty > 0, 'dirty → Autosave');
});

const CHIP = '<span class="cite" data-src="7" contenteditable="false">(Kafka, 1925)</span>';
const SRC = { id: 8, title: 'Das Schloss', year: '1926', authors: [{ family: 'Kafka' }] };

test('Undo: Beleg bearbeiten, als Blockzitat und entfernen', () => {
  let editEl = mount(`<p>Satz ${CHIP}</p>`);
  let before = editEl.innerHTML;
  let chip = editEl.querySelector('span.cite');
  let r = fakeRange(); r.selectNode(chip);
  ctx({ _citeRange: r, _citeEditEl: chip, citeKind: 'quote', citeLoc: '' })._commitCite(SRC);
  assert.equal(editEl.querySelector('span.cite').getAttribute('data-src'), '8');
  assertStepBefore(before, 'Beleg bearbeiten');

  editEl = mount(`<p>Satz ${CHIP}</p>`);
  before = editEl.innerHTML;
  chip = editEl.querySelector('span.cite');
  r = fakeRange(); r.selectNode(chip);
  ctx({ _citeRange: r, _citeEditEl: chip, citeKind: 'block', citeBlockOk: true, citeLoc: '' })._commitCite(SRC);
  assert.ok(editEl.querySelector('blockquote[data-src="8"]'), 'Blockzitat');
  assertStepBefore(before, 'Beleg → Blockzitat');

  editEl = mount(`<p>Satz ${CHIP}</p>`);
  before = editEl.innerHTML;
  chip = editEl.querySelector('span.cite');
  ctx({ _citeEditEl: chip, _citeRange: null })._removeCite();
  assert.ok(!(editEl.querySelector('span.cite')));
  assertStepBefore(before, 'Beleg entfernen');
});

test('Undo: Beleg als Blockzitat einfügen (neuer Chip)', () => {
  const editEl = mount('<p>Zitierter Satz</p>');
  const before = editEl.innerHTML;
  const r = fakeRange(); r.setStart(editEl.querySelector('p').firstChild, 3);
  ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'block', citeBlockOk: true, citeLoc: '' })._commitCite(SRC);
  assert.ok(editEl.querySelector('blockquote > p > span.cite'));
  assertStepBefore(before, 'Blockzitat einfügen');
});

test('Undo: Bild-Metadaten übernehmen und Abbildung entfernen', () => {
  let editEl = mount('<figure><img src="/a.png" alt=""><figcaption>L</figcaption></figure><p>x</p>');
  let before = editEl.innerHTML;
  ctx({ _imageEl: editEl.querySelector('figure'), imageAlt: 'Ein Hund', imageCredit: '' }).applyImageMeta();
  assert.equal(editEl.querySelector('img').getAttribute('alt'), 'Ein Hund');
  assertStepBefore(before, 'Bild-Meta');

  editEl = mount('<figure><img src="/a.png" alt=""><figcaption>L</figcaption></figure><p>x</p>');
  before = editEl.innerHTML;
  ctx({ _imageEl: editEl.querySelector('figure') }).removeImage();
  assert.ok(!(editEl.querySelector('figure')));
  assertStepBefore(before, 'Bild entfernen');
});

test('Undo: Diagramm bearbeiten und entfernen', async () => {
  let editEl = mount('<pre class="mermaid" contenteditable="false">flowchart TD\n  A --> B</pre><p>x</p>');
  let before = editEl.innerHTML;
  await ctx({ _diagramEditEl: editEl.querySelector('pre'), diagramSource: 'flowchart TD\n  A --> C' }).applyDiagram();
  assert.match(editEl.querySelector('pre').textContent, /A --> C/);
  assertStepBefore(before, 'Diagramm bearbeiten');

  editEl = mount('<pre class="mermaid" contenteditable="false">flowchart TD\n  A --> B</pre><p>x</p>');
  before = editEl.innerHTML;
  await ctx({ _diagramEditEl: editEl.querySelector('pre') }).removeDiagram();
  assert.ok(!(editEl.querySelector('pre')));
  assertStepBefore(before, 'Diagramm entfernen');
});

test('Undo: Tabelle bearbeiten und entfernen', async () => {
  const TBL = '<table contenteditable="false"><thead><tr><th scope="col">K</th></tr></thead><tbody><tr><td>a</td></tr></tbody></table><p>x</p>';
  let editEl = mount(TBL);
  let before = editEl.innerHTML;
  const { tableModel } = await import('../../public/js/table/table-html.js');
  const model = tableModel(editEl.querySelector('table'));
  model.rows[0][0].text = 'b';
  ctx({ _tableEditEl: editEl.querySelector('table'), tableEditing: true, tableModelState: model, _dialogSnapshot: 'alt' }).applyTable();
  assert.match(editEl.querySelector('td').textContent, /b/);
  assertStepBefore(before, 'Tabelle bearbeiten');

  editEl = mount(TBL);
  before = editEl.innerHTML;
  await ctx({ _tableEditEl: editEl.querySelector('table') }).removeTable();
  assert.ok(!(editEl.querySelector('table')));
  assertStepBefore(before, 'Tabelle entfernen');
});

// ── Befund 7: gesicherte Range/Chip beim Übernehmen erneut prüfen ───────────

test('_commitCiteEdit: Chip inzwischen weg → nichts eingefügt, Hinweis', () => {
  const editEl = mount(`<p>Satz ${CHIP}</p>`);
  const chip = editEl.querySelector('span.cite');
  const r = fakeRange(); r.selectNode(chip);
  // Remote-Update ersetzt den Inhalt, während der Picker offen ist.
  editEl.innerHTML = '<p>Neuer Stand</p>';
  window.__app.toasts = [];
  ctx({ _citeRange: r, _citeEditEl: chip, citeKind: 'quote', citeLoc: '' })._commitCite(SRC);
  assert.equal(editEl.innerHTML, '<p>Neuer Stand</p>', 'nichts eingefügt');
  assert.equal(window.__app.toasts.length, 1, 'Hinweis gezeigt');
});

test('_commitCite / _commitXref: abgehängte Range wird neu bestimmt statt ins Leere zu schreiben', () => {
  const editEl = mount('<p>Alt</p>');
  const old = editEl.querySelector('p');
  const r = fakeRange(); r.setStart(old.firstChild, 1);
  editEl.innerHTML = '<p>Neu</p>';
  ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'quote', citeLoc: '' })._commitCite(SRC);
  assert.ok(editEl.querySelector('p span.cite'), 'Beleg im aktuellen Inhalt (Ende)');
  assert.ok(!(old.querySelector('span.cite')), 'nicht in den abgehängten Knoten');

  const editEl2 = mount('<p>Alt</p>');
  const old2 = editEl2.querySelector('p');
  const r2 = fakeRange(); r2.setStart(old2.firstChild, 1);
  editEl2.innerHTML = '<p>Neu</p>';
  ctx({ _xrefRange: r2, xrefFmt: 'label' })._commitXref({ kind: 'chapter', target: 3, title: 'Kap', number: '1' });
  assert.ok(editEl2.querySelector('p [data-xref]'), 'Verweis im aktuellen Inhalt');
  assert.ok(!(old2.querySelector('[data-xref]')));
});
