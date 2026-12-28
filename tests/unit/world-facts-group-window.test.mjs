// Weltfakten-Karte: die Gruppen rendern schrittweise über alle Kategorien. Ein
// Fenster nur je Kategorie half nicht — zwölf Kategorien à höchstens 40 Zeilen
// standen trotzdem auf einmal im DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const factories = {};
globalThis.window = globalThis;
globalThis.Alpine = { data: (n, f) => { factories[n] = f; }, store: () => ({ uiLocale: 'de' }), raw: (x) => x };
globalThis.__app = { t: (k) => k };
const { registerWorldFactsCard } = await import('../../public/js/cards/world-facts-card.js');
registerWorldFactsCard();

function card(sizes) {
  const c = factories.worldFactsCard();
  const groups = sizes.map((n, i) => ({ kategorie: 'k' + i, fakten: Array.from({ length: n }, (_, j) => ({ id: i * 1000 + j })) }));
  Object.defineProperty(c, 'wfGrouped', { get: () => groups, configurable: true });
  return c;
}
const names = (c) => c.wfGroupsShown.map((g) => g.kategorie);

test('grosses Buch: erst nur die oberen Gruppen, der Rest zählt als Überhang', () => {
  const c = card([10, 100, 30, 30, 30]);
  assert.deepEqual(names(c), ['k0', 'k1']);
  assert.equal(c.wfGroupsRest, 90);
});

test('jedes Nachladen bringt mindestens eine Gruppe, am Ende alle', () => {
  const c = card([40, 40, 1, 40, 200, 3]);
  let before = names(c).length, steps = 0;
  while (c.wfGroupsRest > 0) {
    c.wfGroupsMore();
    assert.ok(names(c).length > before);
    before = names(c).length;
    assert.ok(++steps < 10);
  }
  assert.equal(before, 6);
});

test('Nachladen innerhalb einer Gruppe blendet keine spätere Gruppe wieder aus', () => {
  const c = card([39, 200, 5]);
  assert.deepEqual(names(c), ['k0', 'k1']);
  c.listWindowMore('k0');
  c.listWindowMore('k1');
  assert.deepEqual(names(c), ['k0', 'k1']);
});

test('kleines Buch: alle Gruppen sofort', () => {
  const c = card([5, 8, 12]);
  assert.equal(names(c).length, 3);
  assert.equal(c.wfGroupsRest, 0);
});

test('Ereignisse und Schauplätze: schwere Zeilen starten mit dem kleinen Fenster', async () => {
  const { LIST_WINDOW_STEP, LIST_WINDOW_STEP_HEAVY } = await import('../../public/js/list-window.js');
  assert.ok(LIST_WINDOW_STEP_HEAVY < LIST_WINDOW_STEP);
  for (const [file, reg, name] of [['ereignisse-card', 'registerEreignisseCard', 'ereignisseCard'], ['orte-card', 'registerOrteCard', 'orteCard']]) {
    (await import(`../../public/js/cards/${file}.js`))[reg]();
    assert.equal(factories[name]().listWindowStep, LIST_WINDOW_STEP_HEAVY, name);
  }
});
