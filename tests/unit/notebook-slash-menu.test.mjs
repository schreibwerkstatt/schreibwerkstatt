// Slash-Menü des NOTEBOOK-Editors (public/js/editor/notebook/toolbar/slash.js,
// slash-filter.js): Verhalten, das ohne Editing-Default prüfbar ist (linkedom).
// Tastatur, Fokus, Scrollen und Klick daneben gegen die echte App:
// tests/e2e-app/notebook-slash-menu.spec.js.
//
//   1. Gleiche Art im leeren Block ist ein No-Op (keine dreigeteilte Liste,
//      kein Zitat im Zitat) — wie im Umwandeln-Modus.
//   2. Datum/Zeit landet als Text im Block, die Blockart bleibt (Verlaufszeile,
//      Listenzeile, Checkbox-Zeile, Überschrift).
//   3. Getipptes «/…» bleibt in BEIDEN Modi als Text; in der Checkbox-Zeile im
//      `.todo-text`, nie vor der Checkbox.
//   4. Ein losgelöster Trigger-Block schliesst das Menü beim Nachziehen.
//   5. Filter: Wortanfang vor Teilstring, Gruppen bleiben zusammen, Suchbegriffe
//      aus i18n; führendes Leerzeichen = kein Treffer.
//   6. «Zuletzt»: zuletzt gewählte Einträge oben, nur ohne Filter.
//   7. Maus-Markierung nur bei echter Bewegung (nicht beim Scrollen darunter).

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
globalThis.matchMedia = window.matchMedia;
globalThis.Alpine = { store: () => ({ uiLocale: 'de' }) };
if (typeof document.getSelection !== 'function') document.getSelection = () => null;

// localStorage-Stub für «Zuletzt».
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { toolbarCardMethods } = await import('../../public/js/editor/notebook/toolbar.js');
const { SLASH_ITEMS } = await import('../../public/js/editor/notebook/toolbar/_shared.js');

const LABELS = {
  'editor.slash.paragraph': 'Absatz',
  'editor.slash.h2': 'Überschrift 2',
  'editor.slash.h3': 'Überschrift 3',
  'editor.slash.blockquote': 'Blockzitat',
  'editor.slash.list': 'Aufzählung',
  'editor.slash.olist': 'Nummerierte Liste',
  'editor.slash.todo': 'Checkliste',
  'editor.slash.bild': 'Bild einfügen',
  'editor.slash.tabelle': 'Tabelle',
  'editor.slash.jetzt': 'Datum + Zeit einfügen',
  'editor.slash.zeit': 'Uhrzeit einfügen',
  'editor.slash.alias.bild': 'foto image grafik',
  'editor.slash.alias.blockquote': 'zitat quote',
};
window.__app = { focusActive: false, editMode: true, _markEditDirty() {}, t: (k) => LABELS[k] ?? k };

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
const strip = (s) => s.replace(/\s+data-bid="[^"]*"/g, '');
const item = (key) => SLASH_ITEMS.find((i) => i.key === key);
const ctx = (block, extra = {}) => ({
  ...toolbarCardMethods, _slashBlock: block, _slashConvert: false,
  slashShow: true, slashQuery: '', slashIdx: 0, ...extra,
});

// ── 1. Gleiche Art im leeren Block ───────────────────────────────────────────

test('«Aufzählung» in leerer Listenzeile: Liste bleibt ganz', () => {
  const ed = mount('<ul><li>A</li><li><br></li><li>C</li></ul>');
  ctx(ed.querySelectorAll('li')[1])._applySlashItem(item('list'));
  assert.equal(strip(ed.innerHTML), '<ul><li>A</li><li><br></li><li>C</li></ul>');
});

test('«Nummerierte Liste» in leerer ol-Zeile: Liste bleibt ganz', () => {
  const ed = mount('<ol><li>A</li><li><br></li></ol>');
  ctx(ed.querySelectorAll('li')[1])._applySlashItem(item('olist'));
  assert.equal(strip(ed.innerHTML), '<ol><li>A</li><li><br></li></ol>');
});

test('«Checkliste» in leerer Checkbox-Zeile: Liste bleibt ganz', () => {
  const html = '<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">A</span></li>'
    + '<li class="todo-item"><input type="checkbox"><span class="todo-text"><br></span></li></ul>';
  const ed = mount(html);
  ctx(ed.querySelectorAll('li')[1])._applySlashItem(item('todo'));
  assert.equal(strip(ed.innerHTML), html);
});

test('«Blockzitat» in leerer Zitatzeile: kein Zitat im Zitat', () => {
  const ed = mount('<blockquote><p>A</p><p><br></p></blockquote>');
  ctx(ed.querySelectorAll('p')[1])._applySlashItem(item('blockquote'));
  assert.equal(strip(ed.innerHTML), '<blockquote><p>A</p><p><br></p></blockquote>');
});

test('«Aufzählung» in leerer ol-Zeile wandelt weiterhin (andere Art)', () => {
  const ed = mount('<ol><li>A</li><li><br></li></ol>');
  ctx(ed.querySelectorAll('li')[1])._applySlashItem(item('list'));
  assert.equal(strip(ed.innerHTML), '<ol><li>A</li></ol><ul><li><br></li></ul>');
});

// ── 2. Datum/Zeit als Text, Blockart bleibt ──────────────────────────────────

test('Datum in leerer Verlaufszeile: Zeile behält ihre Nachrichtenart', () => {
  const ed = mount('<div class="msg-thread"><p class="msg-in">Hi</p><p class="msg-out"><br></p></div>');
  ctx(ed.querySelectorAll('p')[1])._applySlashItem(item('heute'));
  const line = ed.querySelectorAll('div.msg-thread > p')[1];
  assert.ok(line, 'Zeile steht noch im Verlauf');
  assert.equal(line.className, 'msg-out');
  assert.match(line.textContent, /\d/);
});

test('Datum in leerer Listenzeile: bleibt in der Liste', () => {
  const ed = mount('<ul><li>A</li><li><br></li><li>C</li></ul>');
  ctx(ed.querySelectorAll('li')[1])._applySlashItem(item('heute'));
  assert.equal(ed.children.length, 1, 'Liste nicht aufgetrennt');
  assert.match(ed.querySelectorAll('li')[1].textContent, /\d/);
});

test('Datum in leerer Checkbox-Zeile: Text im .todo-text, Checkbox bleibt', () => {
  const ed = mount('<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text"><br></span></li></ul>');
  ctx(ed.querySelector('li'))._applySlashItem(item('zeit'));
  const li = ed.querySelector('li');
  assert.equal(li.firstElementChild.tagName, 'INPUT');
  assert.match(li.querySelector('.todo-text').textContent, /\d/);
});

test('Datum in leerer Überschrift: bleibt Überschrift', () => {
  const ed = mount('<h2><br></h2>');
  ctx(ed.querySelector('h2'))._applySlashItem(item('jetzt'));
  assert.equal(ed.firstElementChild.tagName, 'H2');
  assert.match(ed.firstElementChild.textContent, /\d/);
});

// ── 3. Getipptes bleibt als Text ─────────────────────────────────────────────

test('Unsichtbar schliessen im leeren Block: «/» + Eingabe bleibt als Text', () => {
  const ed = mount('<p>A</p><p><br></p>');
  const c = ctx(ed.querySelectorAll('p')[1], { slashQuery: 'xy' });
  c._closeSlash({ literal: true, quiet: true });
  assert.equal(ed.querySelectorAll('p')[1].textContent, '/xy');
  assert.equal(c.slashShow, false);
});

test('Unsichtbar schliessen in einer Checkbox-Zeile: Text im .todo-text, nicht vor der Checkbox', () => {
  const ed = mount('<ul class="todo"><li class="todo-item"><input type="checkbox"><span class="todo-text">usr</span></li></ul>');
  ctx(ed.querySelector('li'), { _slashConvert: true, slashQuery: 'x' })._closeSlash({ literal: true, quiet: true });
  const li = ed.querySelector('li');
  assert.equal(li.firstElementChild.tagName, 'INPUT');
  assert.equal(li.querySelector('.todo-text').textContent, '/xusr');
});

// ── 4. Losgelöster Trigger-Block ─────────────────────────────────────────────

test('Nachziehen mit losgelöstem Trigger-Block schliesst das Menü', () => {
  const ed = mount('<p><br></p>');
  const block = ed.firstElementChild;
  block.remove();
  const c = ctx(block);
  c._updateSlashPosition();
  assert.equal(c.slashShow, false);
});

// ── 5. Filter ────────────────────────────────────────────────────────────────

const filtered = (q, extra = {}) => ctx(null, { slashQuery: q, ...extra }).slashItems().map((i) => i.key);

test('Filter: Wortanfang vor Teilstring, exakter Key zuerst', () => {
  const keys = filtered('liste');
  assert.ok(keys.indexOf('olist') < keys.indexOf('todo'), keys.join(','));
  // «zeit»: der Eintrag mit diesem Namen vor «Datum + Zeit» (sonst Reihenfolge der Liste).
  assert.equal(filtered('zeit')[0], 'zeit');
  // «über»: Überschriften vor Treffern mitten im Wort.
  assert.deepEqual(filtered('über').slice(0, 2), ['h2', 'h3']);
});

test('Filter: Suchbegriffe aus i18n («image» findet das Bild, «zitat» das Blockzitat)', () => {
  assert.equal(filtered('image')[0], 'bild');
  assert.equal(filtered('zitat')[0], 'blockquote');
});

test('Filter: Gruppe mit dem besten Treffer zuerst, Gruppen zusammenhängend', () => {
  const r = ctx(null, { slashQuery: 'ta' }).slashItems();
  assert.equal(r[0].key, 'tabelle', 'Tabelle (Wortanfang) vor Teilstring-Treffern');
  const seen = [];
  for (const it of r) if (seen.at(-1) !== it.group) seen.push(it.group);
  assert.equal(new Set(seen).size, seen.length, `Gruppen zerrissen: ${seen.join(',')}`);
});

test('Filter: führendes Leerzeichen ist kein Treffer', () => {
  assert.deepEqual(filtered(' '), []);
});

// ── 6. Zuletzt benutzt ───────────────────────────────────────────────────────

test('«Zuletzt»: gewählte Einträge stehen oben, nur ohne Filter, höchstens drei', () => {
  store.clear();
  for (const key of ['h2', 'todo', 'list', 'blockquote']) {
    const ed = mount('<p><br></p>');
    ctx(ed.firstElementChild)._applySlashItem(item(key));
  }
  const r = ctx(null).slashItems();
  const recent = r.filter((i) => i.group === 'recent').map((i) => i.key);
  assert.deepEqual(recent, ['blockquote', 'list', 'todo']);
  assert.equal(r[0].key, 'blockquote');
  assert.ok(!ctx(null, { slashQuery: 'a' }).slashItems().some((i) => i.group === 'recent'));
  // Umwandeln-Modus: nur Blocktypen, auch in «Zuletzt».
  store.set('slash:recent', JSON.stringify(['tabelle', 'h2']));
  const conv = ctx(null, { _slashConvert: true }).slashItems().filter((i) => i.group === 'recent').map((i) => i.key);
  assert.deepEqual(conv, ['h2']);
  store.clear();
});

// ── 7. Maus ──────────────────────────────────────────────────────────────────

test('Maus markiert nur bei echter Bewegung', () => {
  const c = ctx(null, { slashIdx: 0 });
  c._slashHover({ clientX: 10, clientY: 10 }, 3);
  assert.equal(c.slashIdx, 3);
  c.slashIdx = 5; // Tastatur
  c._slashHover({ clientX: 10, clientY: 10 }, 4); // Liste scrollte unter dem Zeiger
  assert.equal(c.slashIdx, 5);
  c._slashHover({ clientX: 11, clientY: 30 }, 4);
  assert.equal(c.slashIdx, 4);
});

// ── Kürzel ───────────────────────────────────────────────────────────────────

test('Kürzel stehen an Trennlinie und Datum, sonst nirgends', () => {
  const r = ctx(null).slashItems();
  const withKbd = r.filter((i) => i.kbd).map((i) => i.key).sort();
  assert.deepEqual(withKbd, ['heute', 'hr', 'jetzt']);
});
