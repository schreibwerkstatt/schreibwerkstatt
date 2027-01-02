// Titel im Aktionsmenü (DESIGN.md «Context-Menu», «Titel — wann einer steht»):
//   1. Menü an einem Element (teleportiert, actionMenuPanel): jeder Zweig
//      beginnt mit `.context-menu-header` (Name des Elements).
//   2. Menü am Knopf (menu()): kein einzelner Titel; mehrere Gruppen-Köpfe
//      sind erlaubt, ein Wert-Menü steht in VALUE_MENUS.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { PARTIALS_DIR } from './_helpers/scan.mjs';

// Auslöser zeigt den Wert, der Titel nennt, was gewählt wird.
const VALUE_MENUS = new Set(['aside-picker.html', 'editor-page-status.html', 'book-editor-scope.html']);
// Zweige ohne Element: Rechtsklick auf die leere Fläche.
const NO_ELEMENT = [['motiv-graph-menu.html', "graphMenuKind() === 'canvas'"]];

const hasClass = (el, c) => (el?.getAttribute('class') || '').split(/\s+/).includes(c);
const isTitle = (el) => hasClass(el, 'context-menu-header') && !hasClass(el, 'context-menu-header--inline');
// linkedom legt Template-Inhalt je nach Tiefe in .content oder als Kinder ab.
const kids = (el) => {
  const own = [...el.children];
  return own.length || el.tagName !== 'TEMPLATE' ? own : [...(el.content?.children || [])];
};
const walk = (el, out = []) => {
  for (const k of kids(el)) { out.push(k); walk(k, out); }
  return out;
};

const menus = [];
for (const file of readdirSync(PARTIALS_DIR).filter(f => f.endsWith('.html'))) {
  const html = readFileSync(join(PARTIALS_DIR, file), 'utf8');
  if (!html.includes('context-menu')) continue;
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${html}</body></html>`);
  for (const el of walk(document.body)) if (hasClass(el, 'context-menu')) menus.push({ file, el });
}

test('Menü an einem Element: jeder Zweig beginnt mit dem Namen des Elements', () => {
  const bad = [];
  let branches = 0;
  for (const { file, el } of menus) {
    if (!/^actionMenuPanel\(/.test(el.getAttribute('x-bind') || '')) continue;
    for (const tpl of kids(el)) {
      const cond = tpl.getAttribute('x-if') || tpl.getAttribute('x-for') || '';
      if (NO_ELEMENT.some(([f, c]) => f === file && cond.includes(c))) continue;
      branches++;
      const root = tpl.tagName === 'TEMPLATE' ? kids(tpl)[0] : tpl;
      if (!root || !isTitle(kids(root)[0])) bad.push(`${file}: ${cond || tpl.outerHTML.slice(0, 80)}`);
    }
  }
  assert.ok(branches >= 20, `nur ${branches} Zweige gefunden — Scan greift nicht`);
  assert.deepEqual(bad, [], 'Zweige ohne Titel zuoberst');
});

test('Menü am Knopf: kein einzelner Titel, der den Knopf wiederholt', () => {
  const bad = [];
  let n = 0;
  for (const { file, el } of menus) {
    if (el.getAttribute('x-bind') !== 'panel') continue;
    n++;
    if (walk(el).filter(isTitle).length === 1 && !VALUE_MENUS.has(file)) bad.push(file);
  }
  assert.ok(n >= 8, `nur ${n} Menüs gefunden — Scan greift nicht`);
  assert.deepEqual(bad, []);
});
