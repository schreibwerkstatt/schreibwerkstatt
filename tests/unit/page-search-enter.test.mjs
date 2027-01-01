// Seitenbaum-Suche: Enter/Pfeile lesen den Wert des Feldes, nicht den verzoegerten
// Model-Wert (x-model.debounce.200ms in sidebar-search.html). Sonst oeffnet
// «tippen + sofort Enter» den ersten Abschnitt des ungefilterten Baums, und der
// nachlaufende Debounce setzt die Suche nach dem Leeren wieder.

import { test } from 'node:test';
import { strict as assert } from 'node:assert';

import { shortcutsMethods } from '../../public/js/editor/shortcuts.js';

function makeHost() {
  const tree = [
    { id: 1, pages: [{ id: 10, name: 'Anfang' }] },
    { id: 2, pages: [{ id: 20, name: 'Kapitel zwoelf' }] },
  ];
  const host = {
    ...shortcutsMethods,
    pageSearch: '',
    pageSearchActiveIndex: 0,
    _pageSearchActiveId: null,
    opened: null,
    selectPage(p) { this.opened = p.id; },
    $nextTick() {},
    get filteredTree() {
      const q = this.pageSearch.toLowerCase();
      if (!q) return tree;
      return tree
        .map(it => ({ ...it, pages: it.pages.filter(p => p.name.toLowerCase().includes(q)) }))
        .filter(it => it.pages.length);
    },
  };
  return host;
}

test('Enter direkt nach dem Tippen oeffnet den Treffer der getippten Suche', () => {
  const host = makeHost();
  const input = { value: 'zwoelf', blur() {} };
  host.onPageSearchKeydown({ key: 'Enter', target: input, preventDefault() {} });
  assert.equal(host.opened, 20);
  assert.equal(host.pageSearch, '');
  assert.equal(input.value, '', 'Feld geleert, damit der nachlaufende Debounce die Suche nicht zurueckschreibt');
});

test('Pfeil direkt nach dem Tippen markiert den ersten Treffer der getippten Suche, der naechste blaettert', () => {
  const host = makeHost();
  const input = { value: 'a', blur() {} };
  const ev = { key: 'ArrowDown', target: input, preventDefault() {} };
  host.onPageSearchKeydown(ev);
  assert.equal(host.pageSearch, 'a');
  // Treffer fuer «a»: Anfang, Kapitel zwoelf
  assert.equal(host._pageSearchActiveId, 10);
  host.onPageSearchKeydown(ev);
  assert.equal(host._pageSearchActiveId, 20);
});

test('Escape bei noch laufendem Debounce leert auch das Feld', () => {
  const host = makeHost();
  const input = { value: 'zw', blur() {} };
  host.onPageSearchKeydown({ key: 'Escape', target: input, preventDefault() {} });
  assert.equal(input.value, '');
  assert.equal(host.pageSearch, '');
});
