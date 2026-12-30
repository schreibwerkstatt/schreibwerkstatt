// Slash-Menü des NOTEBOOK-Editors: Umwandeln ohne Verlust und mehrere Absätze
// auf einmal (public/js/editor/notebook/toolbar/slash.js, slash-multi.js,
// slash-filter.js). Eingabewege, Fokus und Bubble-Knopf gegen die echte App:
// tests/e2e-app/notebook-slash-convert.spec.js.
//
//   1. Die Block-ID (`data-bid`) reist mit dem Text — Leser-Kommentare hängen daran.
//   2. `li > p` aus Import-Markup: der neue Block steht nie in der Liste.
//   3. Zeilen eines Code-Blocks bleiben Zeilen.
//   4. Kam Text in den leeren Trigger-Block, wird er umgewandelt, nicht ersetzt.
//   5. Filter findet Umlaute auch als Grundbuchstabe und als ae/oe/ue.
//   6. Mehrere Absätze werden EIN Zitat/Gedicht/eine Liste; Überschrift je Absatz.

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.NodeFilter = { SHOW_TEXT: 4 };
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;
globalThis.Alpine = { store: () => ({ uiLocale: 'de' }) };
if (typeof document.getSelection !== 'function') document.getSelection = () => null;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };

const { toolbarCardMethods } = await import('../../public/js/editor/notebook/toolbar.js');
const { SLASH_ITEMS } = await import('../../public/js/editor/notebook/toolbar/_shared.js');
const { rankSlashItems } = await import('../../public/js/editor/notebook/toolbar/slash-filter.js');
const { resolveCurrentQuote } = await import('../../public/js/share-anchor.js');
globalThis.CSS ??= { escape: (s) => s };

window.__app = { focusActive: false, editMode: true, _markEditDirty() {}, t: (k) => k };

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
  return editEl;
}
const item = (key) => SLASH_ITEMS.find((i) => i.key === key);
const ctx = (block, extra = {}) => ({
  ...toolbarCardMethods, _slashBlock: block, _slashConvert: false, _slashLines: null,
  slashShow: true, slashQuery: '', slashIdx: 0, ...extra,
});
const convert = (ed, sel, key) => {
  ctx(ed.querySelector(sel), { _slashConvert: true })._applySlashItem(item(key));
  return ed.innerHTML;
};
const convertAll = (ed, sel, key) => {
  const lines = [...ed.querySelectorAll(sel)];
  ctx(lines[0], { _slashConvert: true, _slashLines: lines })._applySlashItem(item(key));
  return ed.innerHTML;
};

test('Block-ID: Absatz ↔ Überschrift behält sie, der Kommentar-Anker trifft weiter', () => {
  const ed = mount('<p data-bid="a1">Titel hier</p>');
  assert.equal(convert(ed, 'p', 'h2'), '<h2 data-bid="a1">Titel hier</h2>');
  assert.equal(resolveCurrentQuote(ed, { bid: 'a1', quote: 'Titel', start: 0, end: 5 }).status, 'match');
  assert.equal(convert(ed, 'h2', 'h3'), '<h3 data-bid="a1">Titel hier</h3>');
});

test('Block-ID: in Zitat und Gedicht trägt sie die Zeile, in Liste und Checkliste der Block', () => {
  assert.equal(convert(mount('<p data-bid="a1">T</p>'), 'p', 'blockquote'), '<blockquote><p data-bid="a1">T</p></blockquote>');
  assert.equal(convert(mount('<p data-bid="a1">T</p>'), 'p', 'poem'), '<div class="poem"><p data-bid="a1">T</p></div>');
  assert.equal(convert(mount('<p data-bid="a1">T</p>'), 'p', 'list'), '<ul data-bid="a1"><li>T</li></ul>');
  assert.match(convert(mount('<p data-bid="a1">T</p>'), 'p', 'todo'), /^<ul[^>]*data-bid="a1"/);
});

test('li > p: Überschrift und andere Liste landen ausserhalb der Liste', () => {
  const src = '<ul><li><p>A</p></li><li><p id="x">B</p></li><li><p>C</p></li></ul>';
  assert.equal(convert(mount(src), '#x', 'h2'), '<ul><li><p>A</p></li></ul><h2>B</h2><ul><li><p>C</p></li></ul>');
  assert.equal(convert(mount(src), '#x', 'olist'), '<ul><li><p>A</p></li></ul><ol><li>B</li></ol><ul><li><p>C</p></li></ul>');
  assert.equal(convert(mount(src), '#x', 'list'), '<ul><li><p>A</p></li><li><p id="x">B</p></li><li><p>C</p></li></ul>', 'gleiche Art: No-Op');
});

test('li > p leer: Überschrift landet ausserhalb der Liste', () => {
  const ed = mount('<ul><li><p>A</p></li><li><p id="x"><br></p></li><li><p>C</p></li></ul>');
  ctx(ed.querySelector('#x'))._applySlashItem(item('h2'));
  assert.equal(ed.innerHTML, '<ul><li><p>A</p></li></ul><h2><br></h2><ul><li><p>C</p></li></ul>');
});

test('Code-Block → Absatz: Zeilen bleiben Zeilen', () => {
  assert.equal(convert(mount('<pre>eins\nzwei\n</pre>'), 'pre', 'paragraph'), '<p>eins<br>zwei</p>');
});

test('Text im Trigger-Block (ohne Taste hineingekommen) wird umgewandelt, nicht ersetzt', () => {
  const ed = mount('<p>A</p><p id="x">Eingefügt</p>');
  ctx(ed.querySelector('#x'))._applySlashItem(item('h2'));
  assert.equal(ed.innerHTML, '<p>A</p><h2>Eingefügt</h2>');
});

test('Filter: Umlaute als Grundbuchstabe und als ae/oe/ue, exaktes «ü» bleibt genau', () => {
  const it = (key, label, aliases = []) => ({ key, label, aliases, group: 'block' });
  const items = [it('h2', 'Überschrift 2'), it('zeit', 'Uhrzeit'), it('x', 'Aufzählung'), it('todo', 'Checkliste', ['häkchen'])];
  const hits = (q) => rankSlashItems(items, q).map((i) => i.key);
  assert.deepEqual(hits('uberschrift'), ['h2']);
  assert.deepEqual(hits('ueber'), ['h2']);
  assert.deepEqual(hits('ü'), ['h2']);
  assert.deepEqual(hits('aufzaehl'), ['x']);
  assert.deepEqual(hits('hakchen'), ['todo']);
});

test('Quellenbeleg: Eintrag öffnet den Beleg-Picker', () => {
  const ed = mount('<p><br></p>');
  let opened = 0;
  ctx(ed.firstElementChild, { openCiteInput() { opened++; } })._applySlashItem(item('beleg'));
  assert.equal(opened, 1);
  assert.equal(ed.innerHTML, '<p><br></p>');
});

const THREE = '<p>V</p><p class="z" data-bid="a1">1</p><p class="z" data-bid="a2">2</p><p class="z" data-bid="a3">3</p><p>N</p>';

test('mehrere Absätze → ein Zitat, ein Gedicht, eine Liste', () => {
  const lines = '<p data-bid="a1">1</p><p data-bid="a2">2</p><p data-bid="a3">3</p>';
  assert.equal(convertAll(mount(THREE), '.z', 'blockquote'), `<p>V</p><blockquote>${lines}</blockquote><p>N</p>`);
  assert.equal(convertAll(mount(THREE), '.z', 'poem'), `<p>V</p><div class="poem">${lines}</div><p>N</p>`);
  assert.equal(convertAll(mount(THREE), '.z', 'olist'), '<p>V</p><ol data-bid="a1"><li>1</li><li>2</li><li>3</li></ol><p>N</p>');
});

test('mehrere Absätze → Überschrift gilt je Absatz', () => {
  assert.equal(convertAll(mount(THREE), '.z', 'h3'),
    '<p>V</p><h3 data-bid="a1">1</h3><h3 data-bid="a2">2</h3><h3 data-bid="a3">3</h3><p>N</p>');
});

test('mehrere Zeilen aus Zitat bzw. Liste zurück in Absätze, der Rest bleibt', () => {
  assert.equal(convertAll(mount('<blockquote><p class="z">1</p><p class="z">2</p><p>3</p></blockquote>'), '.z', 'paragraph'),
    '<p>1</p><p>2</p><blockquote><p>3</p></blockquote>');
  assert.equal(convertAll(mount('<ul><li>0</li><li class="z">1</li><li class="z">2</li></ul>'), '.z', 'paragraph'),
    '<ul><li>0</li></ul><p>1</p><p>2</p>');
});

test('leere Absätze dazwischen trennen das gemeinsame Zitat nicht', () => {
  assert.equal(convertAll(mount('<p class="z">1</p><p><br></p><p class="z">2</p>'), '.z', 'blockquote'),
    '<blockquote><p>1</p><p>2</p></blockquote>');
});

test('ein belegtes Zitat daneben wird nicht vereinnahmt (data-src)', () => {
  assert.equal(convertAll(mount('<blockquote data-src="7"><p>Q</p></blockquote><p class="z">1</p><p class="z">2</p>'), '.z', 'blockquote'),
    '<blockquote data-src="7"><p>Q</p></blockquote><blockquote><p>1</p><p>2</p></blockquote>');
});
