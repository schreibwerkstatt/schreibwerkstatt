// ⌘/Strg+F = Suchfeld der offenen Karte (public/js/filter-search-hotkey.js):
// wann das Kürzel greift, und dass jedes Filter-Suchfeld markiert ist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import { handleFilterSearchEscape, handleFilterSearchHotkey } from '../../public/js/filter-search-hotkey.js';

const PARTIALS = path.resolve(import.meta.dirname, '../../public/partials');

// Felder ohne das Kürzel, mit Grund.
const EXEMPT = {
  'ablage-panel.html': 'neben dem Notebook-Editor, dort gehört das Kürzel der Editor-Suche',
  'reference-oton.html': 'neben dem Notebook-Editor, dort gehört das Kürzel der Editor-Suche',
  'recherche-bulk-bar.html': 'Tag-Eingabe der Mehrfachauswahl, keine Suche',
};

test('jedes .filter-search-input trägt data-hotkey="filterSearch"', () => {
  const missing = [];
  const unmarked = new Set();
  let found = 0;
  for (const f of fs.readdirSync(PARTIALS).filter((n) => n.endsWith('.html'))) {
    const src = fs.readFileSync(path.join(PARTIALS, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const [tag] of src.matchAll(/<input\b(?:"[^"]*"|[^">])*>/g)) {
      if (!/\bfilter-search-input\b/.test(tag)) continue;
      found++;
      if (/data-hotkey="[^"]*filterSearch/.test(tag)) continue;
      unmarked.add(f);
      if (!EXEMPT[f]) missing.push(f);
    }
  }
  assert.ok(found > 15, 'keine Suchfelder gefunden, Markup geändert?');
  assert.deepEqual(missing, [], 'data-hotkey="filterSearch" fehlt (DESIGN.md «Filter-Bar»)');
  assert.deepEqual(Object.keys(EXEMPT).filter((f) => !unmarked.has(f)), [], 'Ausnahme überholt');
});

const F = 'data-hotkey="filterSearch"';
function setup(html, focusId) {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  let active = focusId ? document.getElementById(focusId) : document.body;
  const selected = [];
  for (const el of document.querySelectorAll('input')) {
    el.getClientRects = () => (el.closest('[hidden]') ? [] : [{}]);
    el.focus = () => { active = el; };
    el.select = () => selected.push(el.id);
  }
  const doc = {
    body: document.body,
    get activeElement() { return active; },
    querySelector: (s) => document.querySelector(s),
  };
  const press = (over = {}, app = {}) => {
    const e = {
      key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, repeat: false,
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...over,
    };
    handleFilterSearchHotkey(e, app, doc);
    return e.defaultPrevented;
  };
  return { press, selected, activeId: () => active.id || '' };
}

test('nimmt das erste sichtbare, bedienbare Feld und markiert den Inhalt', () => {
  const s = setup(`<div hidden><input id="a" ${F}></div><input id="b" ${F} disabled><input id="c" ${F}><input id="d" ${F}>`);
  assert.equal(s.press(), true);
  assert.equal(s.activeId(), 'c');
  assert.deepEqual(s.selected, ['c']);
});

test('das Feld beim Fokus geht vor', () => {
  const s = setup(`<section><input id="a" ${F}></section><section><button id="x"></button><input id="b" ${F}></section>`, 'x');
  s.press();
  assert.equal(s.activeId(), 'b');
});

test('Fokus schon im Feld → Browser-Suche, gehaltene Taste nicht', () => {
  const s = setup(`<input id="z" ${F}><input id="a" ${F}>`, 'a');
  assert.equal(s.press(), false);
  assert.equal(s.press({ repeat: true }), true);
  assert.equal(s.activeId(), 'a');
});

test('greift nicht: Editor offen, Dialog offen, kein Feld, mit Shift, schon verbraucht', () => {
  const field = `<input id="a" ${F}>`;
  for (const app of [{ showEditorCard: true }, { showBookEditorCard: true }, { focusActive: true }]) {
    const s = setup(field);
    assert.equal(s.press({}, app), false);
    assert.equal(s.activeId(), '');
  }
  assert.equal(setup(`<dialog open></dialog>${field}`).press(), false);
  assert.equal(setup('<p></p>').press(), false);
  assert.equal(setup(field).press({ shiftKey: true }), false);
  const used = setup(field);
  used.press({ defaultPrevented: true });
  assert.equal(used.activeId(), '');
});

function pressEscape(html, value, over = {}) {
  const { document, Event } = parseHTML(`<html><body>${html}</body></html>`);
  const field = document.getElementById('a');
  field.value = value;
  const log = [];
  field.addEventListener('input', () => log.push(`input:${field.value}`));
  document.querySelector('button')?.addEventListener('click', () => log.push('clear'));
  const e = {
    key: 'Escape', target: field, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...over,
  };
  const saved = globalThis.Event;
  globalThis.Event = Event;
  try { handleFilterSearchEscape(e); } finally { globalThis.Event = saved; }
  return { log, value: field.value, used: e.defaultPrevented && e.stopped };
}

test('Esc leert das gefüllte Suchfeld über sein Lösch-X', () => {
  const x = '<button class="search-clear--icon"></button>';
  const cleared = { log: ['input:', 'clear'], value: '', used: true };
  for (const html of [
    `<span class="filter-search-wrap"><input id="a" ${F} class="filter-search-input">${x}</span>`,
    `<span class="filter-search-wrap"><input id="a" class="filter-search-input">${x}</span>`, // Ablage, O-Töne
    `<span class="search-affix"><input id="a" ${F} class="page-search">${x}</span>`,
    `<div><span class="search-affix"><input id="a" ${F}></span><button class="search-clear"></button></div>`,
  ]) assert.deepEqual(pressEscape(html, 'regen'), cleared, html);
  assert.deepEqual(pressEscape(`<label><input id="a" ${F}></label>`, 'regen'), { log: ['input:'], value: '', used: true });
});

test('Esc bleibt der Umgebung: leeres Feld, Sammel-Eingabe, IME, Zusatztaste', () => {
  const html = `<span class="filter-search-wrap"><input id="a" ${F}><button class="search-clear--icon"></button></span>`;
  assert.equal(pressEscape(html, '').used, false);
  assert.equal(pressEscape(html, 'x', { isComposing: true }).used, false);
  assert.equal(pressEscape(html, 'x', { altKey: true }).used, false);
  assert.equal(pressEscape('<div class="selection-bar"><input id="a" class="filter-search-input"></div>', 'x').used, false);
});
