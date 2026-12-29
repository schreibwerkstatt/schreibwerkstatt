// Figurenliste: Filter «Randfiguren ausblenden» (public/js/book/figuren-randfiguren.js).
// Massgebend ist die Präsenz «randfigur», nicht der Typ. Suche und Typ-Filter
// «Randfigur» finden sie weiterhin, die aufgeklappte Figur bleibt stehen.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const FIG = (id, name, typ, praesenz) => ({ id, name, typ, praesenz, kapitel: [], beziehungen: [] });
const figuren = [
  FIG('a', 'Anna', 'hauptfigur', 'zentral'),
  FIG('b', 'Bote', 'randfigur', 'randfigur'),
  FIG('c', 'Karla', 'randfigur', 'punktuell'),
  FIG('d', 'Dora', 'nebenfigur', ''),
];

async function card(list = figuren) {
  let factory = null;
  const stores = {
    catalog: { figuren: list },
    catalogUi: { figurenFilters: { suche: '', typ: '', kapitelId: '', seiteId: '', sort: '', vorschlaege: '', ohneRand: '' }, selectedFigurId: null },
    nav: { selectedBookId: 1, pages: [] }, shell: { uiLocale: 'de' },
  };
  const root = { $store: stores, t: k => k, _chapterIdOrderMap: new Map(), _chapterLabelMap: new Map(),
    _seitenOptionen: () => [], _kapitelOptionen: () => [] };
  globalThis.window = { Alpine: { data: (_n, fn) => { factory = fn; } }, __app: root };
  globalThis.Alpine = { store: n => stores[n], raw: x => x };
  (await import('../../public/js/cards/figuren-card.js')).registerFigurenCard();
  return { c: factory(), filters: stores.catalogUi.figurenFilters, ui: stores.catalogUi };
}
const ids = c => c.filteredFiguren().map(f => f.id).sort().join('');

test('Filter blendet Figuren mit Präsenz «randfigur» aus, zweiter Klick zeigt sie wieder', async () => {
  const { c } = await card();
  assert.equal(c.figurenRandAnzahl(), 1);
  assert.equal(ids(c), 'abcd', 'Vorgabe: alle sichtbar');
  c.toggleFigurenRandFilter();
  assert.equal(ids(c), 'acd');
  c.toggleFigurenRandFilter();
  assert.equal(ids(c), 'abcd');
});

test('Suche und Typ-Filter «Randfigur» finden ausgeblendete Figuren', async () => {
  const { c, filters } = await card();
  c.toggleFigurenRandFilter();
  filters.suche = 'bote';
  assert.equal(ids(c), 'b');
  filters.suche = '';
  filters.typ = 'randfigur';
  assert.equal(ids(c), 'bc');
});

test('aufgeklappte Randfigur bleibt stehen; ohne Randfiguren wirkt der Filter nicht', async () => {
  const { c, ui } = await card();
  c.toggleFigurenRandFilter();
  ui.selectedFigurId = 'b';
  assert.equal(ids(c), 'abcd');
  const leer = await card(figuren.filter(f => f.id !== 'b'));
  leer.filters.ohneRand = '1';
  assert.equal(leer.c.figurenRandFilterAktiv(), false);
});
