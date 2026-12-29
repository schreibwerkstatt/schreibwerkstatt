// Geprueft wird der gemeinsame Filter-Zustand der Figuren-Karte und der Weg zu
// offenen KI-Vorschlaegen (public/js/book/figuren-vorschlaege.js,
// cards/figuren-card.js, graph/core.js), ohne Alpine:
//   * Zaehlung je Figur, Schulweg nur mit Schulsystem;
//   * Filter «Mit Vorschlägen»: wirkt, haelt die aufgeklappte Figur, faellt ohne
//     Vorschlaege weg, wird vom Sprung aus dem Lebenslauf gesetzt;
//   * Typ und Kapitel gelten in Liste, Alter und Lebenslauf gemeinsam;
//   * «Beziehungen» fuehrt auf den zuletzt gezeigten Graphen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countVorschlaege } from '../../public/js/book/figuren-vorschlaege.js';

const K1 = { chapter_id: 1, name: 'Eins' }, K2 = { chapter_id: 2, name: 'Zwei' };
const figuren = [
  { id: 'a', name: 'Anna', typ: 'hauptfigur', geburtsjahr: 1980, kapitel: [K1], beziehungen: [] },
  { id: 'b', name: 'Beat', typ: 'nebenfigur', geburtsjahr: 1981, kapitel: [K2], beziehungen: [] },
  { id: 'c', name: 'Cora', typ: 'nebenfigur', geburtsjahr: 1982, kapitel: [K1], beziehungen: [] },
];
const stationen = { berufe: { a: [{ status: 'vorschlag' }, { status: 'aktiv' }] }, hobbys: { a: [{ status: 'vorschlag' }] } };

async function card() {
  let factory = null;
  const stores = {
    catalog: { figuren },
    catalogUi: { figurenFilters: { suche: '', typ: '', kapitelId: '', seiteId: '', sort: '', vorschlaege: '' }, selectedFigurId: null },
    nav: { selectedBookId: 1, pages: [] }, shell: { uiLocale: 'de' },
  };
  const root = {
    $store: stores, t: k => k, _chapterIdOrderMap: new Map([[1, 0], [2, 1]]), _chapterLabelMap: new Map(),
    _seitenOptionen: () => [],
    _kapitelOptionen: ids => [...new Set(ids)].map(value => ({ value, label: String(value) })),
  };
  globalThis.window = { Alpine: { data: (_n, fn) => { factory = fn; } }, __app: root };
  globalThis.Alpine = { store: n => stores[n], raw: x => x };
  (await import('../../public/js/cards/figuren-card.js')).registerFigurenCard();
  const c = factory();
  c.$nextTick = () => {};
  c.figurStationenData = stationen;
  return { c, filters: stores.catalogUi.figurenFilters, ui: stores.catalogUi };
}
const ids = list => list.map(f => f.id);

test('Zählung: Berufe + Hobbys + Schulweg, ohne Schulsystem kein Schulweg', () => {
  const wege = { b: { vorschlag: { weg: 'x' } }, c: { vorschlag: null } };
  assert.deepEqual([...countVorschlaege(figuren, wege, stationen)], [['a', 2], ['b', 1]]);
  assert.deepEqual([...countVorschlaege(figuren, null, stationen)], [['a', 2]]);
  assert.equal(countVorschlaege(null, null, null).size, 0);
});

test('Filter «Mit Vorschlägen» wirkt, hält die offene Figur und fällt ohne Vorschläge weg', async () => {
  const { c, filters, ui } = await card();
  c.toggleFigurenVorschlagFilter();
  assert.deepEqual(ids(c.filteredFiguren()), ['a']);
  ui.selectedFigurId = 'c';
  assert.deepEqual(ids(c.filteredFiguren()), ['a', 'c']);
  c.figurStationenData = null;
  assert.equal(filters.vorschlaege, '1');
  assert.equal(c.figurenVorschlagFilterAktiv(), false);
  assert.equal(c.filteredFiguren().length, 3, 'keine leere Liste ohne sichtbaren Filter-Knopf');
});

test('Sprung aus dem Lebenslauf: Liste, übrige Filter leer', async () => {
  const { c, filters } = await card();
  c.figurenGraphModus = 'lebenslauf';
  Object.assign(filters, { typ: 'nebenfigur', kapitelId: 2, suche: 'x' });
  c.zeigeFigurenVorschlaege();
  assert.equal(c.figurenGraphModus, 'liste');
  assert.deepEqual(ids(c.filteredFiguren()), ['a']);
});

test('Typ und Kapitel gelten in Liste, Alter und Lebenslauf', async () => {
  const { c, filters } = await card();
  filters.typ = 'nebenfigur';
  assert.deepEqual(ids(c.filteredFiguren()).sort(), ['b', 'c']);
  assert.deepEqual(ids(c.figurenAlterRows()).sort(), ['b', 'c']);
  assert.ok(!ids(c.figurenLebenslaufKandidaten().liste).includes('a'));
  filters.kapitelId = 1;
  assert.deepEqual(ids(c.filteredFiguren()), ['c']);
  assert.deepEqual(ids(c.figurenAlterRows()), ['c']);
  c._figurenGraphSetKapitel(2);
  assert.deepEqual(ids(c.filteredFiguren()), ['b'], 'Kopfzeilen-Klick im Graph setzt denselben Filter');
});

test('Reiter «Beziehungen» merkt sich den Graphen', async () => {
  const { c } = await card();
  c.renderFigurGraph = () => {};
  assert.equal(c.figurenHauptReiter(), 'liste');
  c.setFigurenHauptReiter('beziehungen');
  assert.equal(c.figurenGraphModus, 'figur');
  c.setFigurenGraphModus('soziogramm');
  assert.equal(c.figurenHauptReiter(), 'beziehungen');
  c.setFigurenHauptReiter('alter');
  c.setFigurenHauptReiter('beziehungen');
  assert.equal(c.figurenGraphModus, 'soziogramm');
  c.setFigurenGraphModus('familie');
  c.setFigurenHauptReiter('liste');
  c.setFigurenHauptReiter('beziehungen');
  assert.equal(c.figurenGraphModus, 'figur', 'ohne Familien-Kanten nicht auf den gesperrten Graphen');
});
