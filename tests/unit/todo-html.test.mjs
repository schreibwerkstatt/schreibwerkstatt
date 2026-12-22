// Unit-Tests fuer public/js/editor/shared/todo-html.js — das Setzen des
// `checked`-ATTRIBUTS am n-ten Todo-Kasten des Seiten-HTML.
//
// Warum diese Schicht: der Haken muss als Attribut im serialisierten HTML
// landen, nicht nur als DOM-Property. Nur das ueberlebt den Weg in die
// Persistenz; wer `box.checked` setzt, sieht den Haken und speichert ihn nie.
// Ausserdem muss die Index-Zuordnung Leseansicht -> gespeichertes HTML halten,
// auch wenn die Ansicht Inline-Marks (Lektorat/Chat/Mentions) eingezogen hat.
//
// Assertions gehen ueber einen Re-Parse des Outputs, nicht ueber Regex auf die
// Attribut-Schreibweise: `checked=""` vs. `checked` ist Serializer-Detail
// (Chromium vs. linkedom), das `hasAttribute` beider Welten gleich beantwortet.
//
// Setup analog tests/unit/paste-sanitize.test.mjs: linkedom als DOM, DOMParser
// gestubt (linkedoms eigener wickelt 'text/html'-Fragmente nicht in <body>).

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';

const { window } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window = window;
globalThis.document = window.document;
globalThis.Node = window.Node;
globalThis.HTMLElement = window.HTMLElement;

class StubDOMParser {
  parseFromString(html, _type) {
    return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;
  }
}
globalThis.DOMParser = StubDOMParser;

const { setTodoCheckedAt, todoBoxIndex, TODO_BOX_SEL } =
  await import('../../public/js/editor/shared/todo-html.js');

// Markup-SSoT: editor/notebook/toolbar/slash.js
const item = (txt, checked = false) =>
  `<li class="todo-item"><input type="checkbox"${checked ? ' checked=""' : ''}><span class="todo-text">${txt}</span></li>`;
const list = (...items) => `<ul class="todo">${items.join('')}</ul>`;

// Haken-Zustand aller Todo-Kaesten aus serialisiertem HTML zurueckgelesen.
function checkedFlags(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  return [...el.querySelectorAll(TODO_BOX_SEL)].map(b => b.hasAttribute('checked'));
}

test('setzt checked als ATTRIBUT (ueberlebt Serialisierung)', () => {
  assert.deepEqual(checkedFlags(setTodoCheckedAt(list(item('Eins')), 0, true)), [true]);
});

test('entfernt checked wieder', () => {
  const out = setTodoCheckedAt(list(item('Eins', true)), 0, false);
  assert.deepEqual(checkedFlags(out), [false]);
  assert.doesNotMatch(out, /checked/);
});

test('trifft genau den n-ten Kasten, Nachbarn bleiben unberuehrt', () => {
  const out = setTodoCheckedAt(list(item('Eins'), item('Zwei'), item('Drei')), 1, true);
  assert.deepEqual(checkedFlags(out), [false, true, false]);
});

test('zaehlt ueber mehrere Todo-Listen hinweg durch', () => {
  const html = `${list(item('A'))}<p>Prosa</p>${list(item('B'), item('C'))}`;
  assert.deepEqual(checkedFlags(setTodoCheckedAt(html, 2, true)), [false, false, true]);
});

test('Checkboxen ausserhalb einer Todo-Liste zaehlen nicht mit', () => {
  const html = `<p><input type="checkbox" id="loose"></p>${list(item('Eins'))}`;
  const out = setTodoCheckedAt(html, 0, true);
  // Index 0 ist der Todo-Kasten, nicht der lose <p>-Input.
  assert.deepEqual(checkedFlags(out), [true]);
  const el = document.createElement('div');
  el.innerHTML = out;
  assert.equal(el.querySelector('#loose').hasAttribute('checked'), false);
});

test('idempotent: zweimal setzen aendert nichts mehr', () => {
  const once = setTodoCheckedAt(list(item('Eins')), 0, true);
  assert.equal(setTodoCheckedAt(once, 0, true), once);
});

test('Prosa, Block-IDs und Marks um die Liste bleiben erhalten', () => {
  const html = `<p data-bid="a1">Text mit <mark class="lektorat-mark">Fund</mark></p>${list(item('Eins'))}`;
  const out = setTodoCheckedAt(html, 0, true);
  assert.match(out, /data-bid="a1"/);
  assert.match(out, /class="lektorat-mark"/);
  assert.match(out, /Text mit/);
});

test('nicht vorhandener Index -> null (kein fremder Haken wird verschoben)', () => {
  assert.equal(setTodoCheckedAt(list(item('Eins')), 3, true), null);
  assert.equal(setTodoCheckedAt(list(item('Eins')), -1, true), null);
  assert.equal(setTodoCheckedAt(list(item('Eins')), 1.5, true), null);
});

test('leeres / falsches HTML -> null', () => {
  assert.equal(setTodoCheckedAt('', 0, true), null);
  assert.equal(setTodoCheckedAt(null, 0, true), null);
  assert.equal(setTodoCheckedAt(undefined, 0, true), null);
});

test('todoBoxIndex: Live-DOM-Index passt zum HTML-Index', () => {
  const view = document.createElement('div');
  view.innerHTML = `${list(item('A'))}<p>x</p>${list(item('B'), item('C'))}`;
  const boxes = [...view.querySelectorAll(TODO_BOX_SEL)];
  assert.equal(boxes.length, 3);
  assert.equal(todoBoxIndex(view, boxes[2]), 2);
});

test('todoBoxIndex: Fremdknoten -> -1', () => {
  const view = document.createElement('div');
  view.innerHTML = `${list(item('A'))}<p><input type="checkbox" id="loose"></p>`;
  assert.equal(todoBoxIndex(view, view.querySelector('#loose')), -1);
  assert.equal(todoBoxIndex(view, null), -1);
  assert.equal(todoBoxIndex(null, view.querySelector(TODO_BOX_SEL)), -1);
});

// Gezielter Patch: nur das `<input>`-Tag des getroffenen Kastens ändert sich,
// der Rest des Seiten-HTML bleibt Byte für Byte. Ein Haken-Klick in der
// Leseansicht darf keinen anderen Inhalt umschreiben (Attribut-Quoting,
// Entities, Void-Schreibweise, Alt-/Import-Markup) — vorher lief das ganze HTML
// durch Parse + Serialize.
test('gezielt: Rest des HTML bleibt byte-gleich (Quoting, Entities, Void-Tags)', () => {
  const before = `<p class=lead>A&#39;s &amp; B<br/>C</p><ul class="todo">`;
  const after = `<span class="todo-text">Eins</span></li></ul><p data-x='1'>Ende</p>`;
  const html = `${before}<li class="todo-item"><input type="checkbox">${after}`;
  assert.equal(setTodoCheckedAt(html, 0, true),
    `${before}<li class="todo-item"><input type="checkbox" checked="">${after}`);
});

test('gezielt: Entfernen trifft jede Schreibweise des Attributs, sonst nichts', () => {
  const tail = `<span class="todo-text">Eins</span></li></ul>`;
  for (const tag of ['<input type="checkbox" checked>', '<input checked type="checkbox">',
    `<input type="checkbox" checked='checked'>`, '<input type="checkbox" CHECKED="">']) {
    const out = setTodoCheckedAt(`<ul class="todo"><li class="todo-item">${tag}${tail}</ul>`.replace('</ul></ul>', '</ul>'), 0, false);
    assert.deepEqual(checkedFlags(out), [false], tag);
    assert.match(out, /<input [^>]*type="checkbox"[^>]*>/, tag);
  }
});

test('gezielt: "checked" in einem fremden Attributwert bleibt stehen', () => {
  const html = `<ul class="todo"><li class="todo-item"><input type="checkbox" checked="" data-note="checked"><span class="todo-text">x</span></li></ul>`;
  const out = setTodoCheckedAt(html, 0, false);
  assert.equal(out, `<ul class="todo"><li class="todo-item"><input type="checkbox" data-note="checked"><span class="todo-text">x</span></li></ul>`);
});

test('gezielt: lose Checkbox davor verschiebt die Tag-Zuordnung nicht', () => {
  const html = `<p><input type="checkbox" id="loose"></p><!-- <input type="checkbox"> -->${list(item('Eins'), item('Zwei'))}`;
  const out = setTodoCheckedAt(html, 1, true);
  assert.equal(out, html.replace(`<input type="checkbox"><span class="todo-text">Zwei`, `<input type="checkbox" checked=""><span class="todo-text">Zwei`));
});
