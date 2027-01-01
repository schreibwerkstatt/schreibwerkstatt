// ⌘/Strg+F = Suchfeld der offenen Karte (public/js/filter-search-hotkey.js):
// wann das Kürzel greift, und dass jedes Filter-Suchfeld markiert ist.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import { handleFilterSearchHotkey } from '../../public/js/filter-search-hotkey.js';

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
