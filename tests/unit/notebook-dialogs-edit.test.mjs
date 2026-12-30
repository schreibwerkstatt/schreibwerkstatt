// Notebook-Editor, Block-Dialoge und Inline-Picker: Zusagen beim Bearbeiten
// eines bestehenden Elements, die ohne gebootete App prüfbar sind.
//
//   table/diagram/image  Ziel beim Übernehmen erneut auflösen: abgehängt
//                        (stiller Block-Merge mountet den Inhalt neu) → über
//                        `data-bid` wiederfinden, sonst Hinweis und nichts
//                        schreiben — nie eine Kopie mit derselben ID am Ende.
//   table                alle Zellen geleert → Rückfrage «entfernen?».
//   diagram              Entfernen fragt nach (wie die Tabelle); zu langer
//                        Quelltext meldet sich sofort beim Übernehmen.
//   cite                 Esc nach Chip-Klick: Caret HINTER den Chip (sonst
//                        überschreibt der nächste Tastendruck den Beleg);
//                        Blockzitat-Chip nie in `<br>`/Liste; erneutes Belegen
//                        eines Blockzitats ersetzt den alten End-Chip.
//   xref                 Querverweis bearbeiten: Ziel/Anzeigeform am Ort
//                        tauschen, atomar, Undo, dirty; Esc hinter den Verweis.
//
// Setup wie notebook-toolbar-review.test.mjs: linkedom + Range/Selection-Attrappen.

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
window.Alpine = globalThis.Alpine;

const fakeSel = {
  ranges: [],
  get rangeCount() { return this.ranges.length; },
  removeAllRanges() { this.ranges = []; },
  addRange(r) { this.ranges.push(r); },
  getRangeAt(i) { return this.ranges[i]; },
  toString() { return ''; },
};
document.getSelection = () => fakeSel;

function fakeRange() {
  return {
    startContainer: null, startOffset: 0, endContainer: null, endOffset: 0, collapsed: true,
    commonAncestorContainer: null,
    setStart(n, o) { this.startContainer = n; this.startOffset = o; this.endContainer = n; this.endOffset = o; this.commonAncestorContainer = n; this.collapsed = true; },
    setStartBefore(n) { this.setStart(n.parentNode, Array.from(n.parentNode.childNodes).indexOf(n)); },
    setStartAfter(n) { this.setStart(n.parentNode, Array.from(n.parentNode.childNodes).indexOf(n) + 1); },
    selectNode(n) { this.setStartBefore(n); this.endOffset = this.startOffset + 1; this.collapsed = false; },
    selectNodeContents(n) { this.setStart(n, 0); this.endOffset = n.childNodes.length; this.collapsed = n.childNodes.length === 0; },
    collapse(toStart) {
      if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
      else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; }
      this.collapsed = true;
    },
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
const { tableModel } = await import('../../public/js/table/table-html.js');

const pushes = [];
const confirms = [];
let confirmAnswer = true;
window.__app = {
  focusActive: false,
  editMode: false,
  t: (k) => k,
  _markEditDirty() { this.dirty = (this.dirty || 0) + 1; },
  _historyPushNow() { pushes.push(document.querySelector('#editor-card .page-content-view--editing')?.innerHTML); },
  appConfirm: async (o) => { confirms.push(o); return confirmAnswer; },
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
  confirms.length = 0;
  confirmAnswer = true;
  fakeSel.ranges = [];
  window.__app.toasts = [];
  window.__app.dirty = 0;
  return editEl;
}

const ctx = (extra = {}) => ({
  ...toolbarCardMethods,
  $refs: {},
  $nextTick: (fn) => fn(),
  _lastEditRange: null,
  ...extra,
});

// Stiller Block-Merge: derselbe Inhalt, frisch gemountet — der beim Öffnen
// gemerkte Knoten hängt danach nicht mehr im Dokument.
function remount(editEl) {
  editEl.innerHTML = editEl.innerHTML; // eslint-disable-line no-self-assign
}

// ── Ziel beim Übernehmen erneut auflösen ────────────────────────────────────

const TBL = '<p>vor</p><table data-bid="aa11bb22" contenteditable="false"><thead><tr><th scope="col">K</th></tr></thead>'
  + '<tbody><tr><td>a</td></tr></tbody></table><p>nach</p><p>Ende</p>';

test('Tabelle: abgehängtes Ziel wird über data-bid wiedergefunden, keine Kopie am Ende', () => {
  const editEl = mount(TBL);
  const old = editEl.querySelector('table');
  const model = tableModel(old);
  model.rows[0][0] = { ...model.rows[0][0], text: 'neu', rich: false };
  remount(editEl);
  ctx({ _tableEditEl: old, tableEditing: true, tableModelState: model, _dialogSnapshot: 'alt' }).applyTable();
  const tables = editEl.querySelectorAll('table');
  assert.equal(tables.length, 1, 'keine zweite Tabelle mit derselben ID');
  assert.equal(tables[0].getAttribute('data-bid'), 'aa11bb22');
  assert.match(tables[0].textContent, /neu/);
  assert.equal(editEl.children[1], tables[0], 'an ihrem Platz, nicht am Ende');
});

test('Tabelle: Ziel ganz weg → Hinweis, nichts eingefügt', () => {
  const editEl = mount(TBL);
  const old = editEl.querySelector('table');
  const model = tableModel(old);
  model.rows[0][0] = { ...model.rows[0][0], text: 'neu', rich: false };
  editEl.innerHTML = '<p>Neuer Stand</p>';
  ctx({ _tableEditEl: old, tableEditing: true, tableModelState: model, _dialogSnapshot: 'alt' }).applyTable();
  assert.equal(editEl.innerHTML, '<p>Neuer Stand</p>');
  assert.equal(window.__app.toasts.length, 1, 'Hinweis gezeigt');
});

const PRE = '<p>vor</p><pre class="mermaid" data-bid="cc33dd44" contenteditable="false">flowchart TD\n  A --> B</pre><p>nach</p>';

test('Diagramm: abgehängtes Ziel wird über data-bid wiedergefunden, keine Kopie am Ende', () => {
  const editEl = mount(PRE);
  const old = editEl.querySelector('pre');
  remount(editEl);
  ctx({ _diagramEditEl: old, diagramEditing: true, diagramSource: 'flowchart TD\n  A --> C' }).applyDiagram();
  const pres = editEl.querySelectorAll('pre');
  assert.equal(pres.length, 1);
  assert.match(pres[0].textContent, /A --> C/);
  assert.equal(editEl.children[1], pres[0]);
});

test('Diagramm: Ziel ganz weg → Hinweis, nichts eingefügt', () => {
  const editEl = mount(PRE);
  const old = editEl.querySelector('pre');
  editEl.innerHTML = '<p>Neuer Stand</p>';
  ctx({ _diagramEditEl: old, diagramEditing: true, diagramSource: 'flowchart TD\n  A --> C' }).applyDiagram();
  assert.equal(editEl.innerHTML, '<p>Neuer Stand</p>');
  assert.equal(window.__app.toasts.length, 1);
});

const FIG = '<p>vor</p><figure data-bid="ee55ff66"><img src="/a.png" alt=""><figcaption>L</figcaption></figure><p>x</p>';

test('Bild: abgehängtes Ziel wird über data-bid wiedergefunden; ganz weg → Hinweis', () => {
  let editEl = mount(FIG);
  let old = editEl.querySelector('figure');
  remount(editEl);
  ctx({ _imageEl: old, imageAlt: 'Ein Hund', imageCredit: '' }).applyImageMeta();
  assert.equal(editEl.querySelector('img').getAttribute('alt'), 'Ein Hund');

  editEl = mount(FIG);
  old = editEl.querySelector('figure');
  editEl.innerHTML = '<p>Neuer Stand</p>';
  ctx({ _imageEl: old, imageAlt: 'Ein Hund', imageCredit: '' }).applyImageMeta();
  assert.equal(editEl.innerHTML, '<p>Neuer Stand</p>');
  assert.equal(window.__app.toasts.length, 1);
});

test('Einfügeziel: abgehängter Anker wird über data-bid wiedergefunden', () => {
  const editEl = mount('<p data-bid="11112222">A</p><p data-bid="33334444">B</p>');
  const after = editEl.querySelector('p');
  remount(editEl);
  const c = ctx();
  const t = c._liveInsertTarget({ replace: null, after });
  assert.equal(t.after, editEl.querySelector('p'), 'frischer Knoten statt des abgehängten');
});

// ── Tabelle leer geräumt / Diagramm entfernen ───────────────────────────────

test('Tabelle: alle Zellen geleert → Rückfrage, dann entfernt', async () => {
  const editEl = mount(TBL);
  const el = editEl.querySelector('table');
  const model = tableModel(el);
  model.header[0] = { ...model.header[0], text: '', rich: false };
  model.rows[0][0] = { ...model.rows[0][0], text: '', rich: false };
  await ctx({ _tableEditEl: el, tableEditing: true, tableModelState: model, _dialogSnapshot: 'alt' }).applyTable();
  assert.equal(confirms.length, 1, 'gefragt');
  assert.equal(confirms[0].message, 'editor.table.emptyRemoveConfirm');
  assert.ok(!editEl.querySelector('table'), 'entfernt');
});

test('Tabelle: alle Zellen geleert, Rückfrage verneint → bleibt, Dialog offen', async () => {
  const editEl = mount(TBL);
  const el = editEl.querySelector('table');
  const model = tableModel(el);
  model.header[0] = { ...model.header[0], text: '', rich: false };
  model.rows[0][0] = { ...model.rows[0][0], text: '', rich: false };
  confirmAnswer = false;
  let closed = false;
  const dlg = { close() { closed = true; } };
  await ctx({ $refs: { tableDlg: dlg }, _tableEditEl: el, tableEditing: true, tableModelState: model, _dialogSnapshot: 'alt' }).applyTable();
  assert.ok(editEl.querySelector('table'));
  assert.equal(closed, false, 'Dialog bleibt offen');
});

test('Diagramm entfernen fragt nach (wie die Tabelle)', async () => {
  const editEl = mount(PRE);
  confirmAnswer = false;
  await ctx({ _diagramEditEl: editEl.querySelector('pre') }).removeDiagram();
  assert.equal(confirms.length, 1);
  assert.ok(editEl.querySelector('pre'), 'verneint → bleibt');
  confirmAnswer = true;
  await ctx({ _diagramEditEl: editEl.querySelector('pre') }).removeDiagram();
  assert.ok(!editEl.querySelector('pre'));
});

test('Diagramm: zu langer Quelltext meldet sich sofort beim Übernehmen', () => {
  mount('<p>x</p>');
  const c = ctx({ diagramSource: 'flowchart TD\n' + 'A-->B\n'.repeat(20000), diagramError: '' });
  assert.equal(c.diagramTooLong(), true);
  c.applyDiagram();
  assert.equal(c.diagramError, 'editor.diagram.tooLong');
});

// ── Beleg-Chip ──────────────────────────────────────────────────────────────

const CHIP = '<span class="cite" data-src="7" contenteditable="false">(Kafka, 1925)</span>';
const SRC = { id: 8, title: 'Das Schloss', year: '1926', authors: [{ family: 'Kafka' }] };

test('Beleg: Esc nach Chip-Klick setzt den Caret HINTER den Chip', async () => {
  const editEl = mount(`<p>Satz ${CHIP} weiter</p>`);
  const chip = editEl.querySelector('span.cite');
  window.__app.editMode = true;
  try {
    const c = ctx();
    await c.openCiteForChip(chip);
    c._closeCite();
  } finally { window.__app.editMode = false; }
  const r = fakeSel.ranges[0];
  assert.ok(r, 'Selektion gesetzt');
  assert.equal(r.collapsed, true, 'kollabiert — kein ausgewählter Chip');
  const idx = Array.from(chip.parentNode.childNodes).indexOf(chip);
  assert.equal(r.startContainer, chip.parentNode);
  assert.equal(r.startOffset, idx + 1, 'hinter dem Chip');
});

test('Blockzitat ohne <p> mit <br>: Chip landet nicht im <br>', () => {
  const editEl = mount('<blockquote>Text<br>mehr</blockquote>');
  const r = fakeRange(); r.setStart(editEl.querySelector('blockquote').lastChild, 2);
  ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'block', citeBlockOk: true, citeLoc: '' })._commitCite(SRC);
  assert.equal(editEl.querySelector('br').childNodes.length, 0, 'nichts im <br>');
  assert.ok(editEl.querySelector('blockquote span.cite[data-src="8"]'));
});

test('Blockzitat mit Liste am Ende: Chip landet in einem Absatz, nicht in der Liste', () => {
  const editEl = mount('<blockquote><p>Erst</p><ul><li>Punkt</li></ul></blockquote>');
  const r = fakeRange(); r.setStart(editEl.querySelector('blockquote p').firstChild, 2);
  ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'block', citeBlockOk: true, citeLoc: '' })._commitCite(SRC);
  assert.ok(!editEl.querySelector('ul span.cite'), 'kein Chip in der Liste');
  assert.ok(editEl.querySelector('blockquote > p span.cite[data-src="8"]'));
});

test('Belegtes Blockzitat erneut belegen: alter End-Chip wird ersetzt, nicht stehen gelassen', () => {
  const editEl = mount(`<blockquote data-src="7"><p>Zitat ${CHIP}</p></blockquote>`);
  const r = fakeRange(); r.setStart(editEl.querySelector('blockquote p').firstChild, 2);
  ctx({ _citeRange: r, _citeEditEl: null, citeKind: 'block', citeBlockOk: true, citeLoc: '' })._commitCite(SRC);
  const chips = editEl.querySelectorAll('span.cite');
  assert.equal(chips.length, 1, 'nur ein Kurzbeleg am Ende');
  assert.equal(chips[0].getAttribute('data-src'), '8');
  assert.equal(editEl.querySelector('blockquote').getAttribute('data-src'), '8');
});

// ── Querverweis bearbeiten ──────────────────────────────────────────────────

const XREF = '<span class="xref" data-xref="chapter" data-xref-id="3" data-xref-fmt="number" contenteditable="false">1</span>';
const TARGETS = [
  { kind: 'chapter', target: '2', title: 'Anfang', number: '1', depth: 1 },
  { kind: 'chapter', target: '3', title: 'Mitte', number: '2', depth: 1 },
  { kind: 'chapter', target: '4', title: 'Ende', number: '3', depth: 1 },
];

test('Querverweis: Öffnen auf einem Verweis liest Ziel und Anzeigeform zurück', async () => {
  const editEl = mount(`<p>siehe ${XREF} dort</p>`);
  const el = editEl.querySelector('span.xref');
  window.__app.editMode = true;
  try {
    const c = ctx();
    await c.openXrefForEl(el);
    assert.equal(c.xrefEditing, true);
    assert.equal(c.xrefFmt, 'number');
    assert.equal(c._xrefEditEl, el);
    c.xrefTargets = TARGETS;
    c._recomputeXrefHits();
    assert.equal(c.xrefHits[0].target, '3', 'aktuelles Ziel steht vorne');
  } finally { window.__app.editMode = false; }
});

test('Querverweis: ein Ziel ohne Nummer und ohne Titel ist gesperrt', () => {
  const editEl = mount('<p>siehe dort</p>');
  const before = editEl.innerHTML;
  const leer = { kind: 'figure', target: 'aaaaaaaaaaaaaaaa', title: '', number: null, depth: 1 };
  const r = fakeRange(); r.selectNode(editEl.querySelector('p').firstChild);
  const c = ctx({ _xrefRange: r, xrefShow: true, xrefFmt: 'label' });
  assert.equal(c.xrefLocked(leer), true);
  assert.equal(c.xrefLocked(TARGETS[0]), false);
  c._commitXref(leer);
  assert.equal(editEl.innerHTML, before, 'kein unsichtbarer Verweis im Text');
  assert.equal(c.xrefShow, true, 'der Picker bleibt offen');
});

test('Querverweis bearbeiten: ersetzt am Ort, atomar, Undo, dirty', () => {
  const editEl = mount(`<p>siehe ${XREF} dort</p>`);
  const before = editEl.innerHTML;
  const el = editEl.querySelector('span.xref');
  const r = fakeRange(); r.selectNode(el);
  ctx({ _xrefRange: r, _xrefEditEl: el, xrefEditing: true, xrefFmt: 'label' })._commitXref(TARGETS[2]);
  const refs = editEl.querySelectorAll('span.xref');
  assert.equal(refs.length, 1, 'kein zweiter Verweis daneben');
  assert.equal(refs[0].getAttribute('data-xref-id'), '4');
  assert.equal(refs[0].hasAttribute('data-xref-fmt'), false, 'Vorgabe-Form trägt kein Attribut');
  assert.equal(refs[0].getAttribute('contenteditable'), 'false');
  assert.equal(editEl.querySelector('p').textContent.replace(/\s+/g, ' '), `siehe ${refs[0].textContent} dort`);
  assert.equal(pushes[0], before, 'Undo-Stand vor der Mutation');
  assert.ok(window.__app.dirty > 0);
});

test('Querverweis bearbeiten: Verweis inzwischen weg → Hinweis, nichts eingefügt', () => {
  const editEl = mount(`<p>siehe ${XREF} dort</p>`);
  const el = editEl.querySelector('span.xref');
  const r = fakeRange(); r.selectNode(el);
  editEl.innerHTML = '<p>Neuer Stand</p>';
  ctx({ _xrefRange: r, _xrefEditEl: el, xrefEditing: true, xrefFmt: 'label' })._commitXref(TARGETS[2]);
  assert.equal(editEl.innerHTML, '<p>Neuer Stand</p>');
  assert.equal(window.__app.toasts.length, 1);
});

test('Querverweis: Esc nach Klick setzt den Caret HINTER den Verweis', async () => {
  const editEl = mount(`<p>siehe ${XREF} dort</p>`);
  const el = editEl.querySelector('span.xref');
  window.__app.editMode = true;
  try {
    const c = ctx();
    await c.openXrefForEl(el);
    c._closeXref();
    assert.equal(c.xrefEditing, false);
    assert.equal(c._xrefEditEl, null);
  } finally { window.__app.editMode = false; }
  const r = fakeSel.ranges[0];
  assert.ok(r?.collapsed);
  assert.equal(r.startOffset, Array.from(el.parentNode.childNodes).indexOf(el) + 1);
});
