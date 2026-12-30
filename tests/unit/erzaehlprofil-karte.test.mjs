// Erzählprofil-Karte: Erzählform mit Ausnahmen, Raster je Abschnitt, Datum.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { erzaehlprofilMethods, gridZeitLabel, GRID_OPEN_MAX_PAGES } from '../../public/js/book/erzaehlprofil.js';

let saved;
beforeEach(() => { saved = globalThis.window; globalThis.window = { __app: { t: (k, p) => k + (p ? JSON.stringify(p) : ''), tn: (k, n) => `${k}:${n}`, $store: { shell: { uiLocale: 'de' } } } }; });
afterEach(() => { globalThis.window = saved; });
const card = (result) => ({ ...erzaehlprofilMethods, erzaehlprofilResult: result });

test('Abweichungen: getrennt nach Perspektive und Erzählzeit, mit Kapiteln', () => {
  const c = card({ chapters: [{ chapter_id: 1, tempus_abweichung: true }, { chapter_id: 2, tempus_abweichung: true, pov_abweichung: true }, { chapter_id: 3 }] });
  assert.deepEqual(c.erzaehlprofilDeviationGroups().map(g => [g.key.replace('erzaehlprofil.deviation', ''), g.chapters.map(x => x.chapter_id)]), [['Pov', [2]], ['Tempus', [1, 2]]]);
});

test('Gemischt: eigene Hinweis-Gruppe nach den Abweichungen', () => {
  const c = card({ chapters: [{ chapter_id: 1, tempus_gemischt: true }, { chapter_id: 2, tempus_abweichung: true, pov_gemischt: true }, { chapter_id: 3, pov_gemischt: true, tempus_gemischt: true }] });
  assert.deepEqual(c.erzaehlprofilDeviationGroups().map(g => [g.key.replace('erzaehlprofil.', ''), !!g.hinweis, g.chapters.map(x => x.chapter_id)]),
    [['deviationTempus', false, [2]], ['mixedPov', true, [2, 3]], ['mixedTempus', true, [1, 3]]]);
});

test('Erzählform: Form des Buchs, Ausnahmen nur erwähnt, wenn es welche gibt', () => {
  const basis = { erzaehlperspektive: 'ich', erzaehlzeit: 'praesens' };
  assert.equal(card({ basis, chapters: [{}, {}] }).erzaehlprofilFormNote(), 'erzaehlprofil.formAll:2');
  assert.equal(card({ basis, chapters: [{}, { pov_abweichung: true }] }).erzaehlprofilFormNote(), 'erzaehlprofil.formChecked:2');
  assert.equal(card({ basis: {}, chapters: [] }).erzaehlprofilFormNote(), 'erzaehlprofil.formUnchecked');
  assert.equal(card({ basis: {}, chapters: [] }).erzaehlprofilFormLabel(), '');
});

test('Zeit: Schreibweise der Ereignisse, Spanne nur bei zwei Enden', () => {
  const t = (k, p) => (k === 'events.span' ? `${p.start} – ${p.ende}` : k);
  const z = (von, bis, vonMonat = null, bisMonat = null) => gridZeitLabel({ von, bis, vonMonat, bisMonat }, t);
  assert.deepEqual([z(2002, 2002), z(2002, 2002, 4, 4), z(2002, 2002, 4, 5), z(1998, 2001), gridZeitLabel(null, t)],
    ['2002', '04.2002', '04.2002 – 05.2002', '1998 – 2001', '–']);
});

const grid = (pageCount = 3) => ({ raster: { pageCount, rows: [
  { key: '1', kind: 'kapitel', chapter_id: 1, page_id: 11, name: 'A', depth: 1, parent_key: null, words: 1200, dialog: 0.314, zeit: null, figur: null },
  { key: '2', kind: 'kapitel', chapter_id: 2, page_id: null, name: 'B', depth: 1, parent_key: null, has_children: true, words: 10, dialog: null, zeit: null, figur: null },
  { key: 'p21', kind: 'seite', chapter_id: 2, page_id: 21, name: 'S', depth: 2, parent_key: '2', words: 10, dialog: 0, zeit: null, figur: null, ich: 0 },
] } });

test('Raster: Kapitel klappen seine Abschnitte ein, ein Einzelabschnitt führt in den Text', () => {
  const c = card(grid());
  c.erzaehlprofilExpanded = c._erzaehlprofilDefaultExpanded();
  assert.deepEqual(c.erzaehlprofilRows().map(r => [r.key, r.ref.type, r.ref.id, r.dialogLabel]),
    [['1', 'seite', 11, '31 %'], ['2', 'kapitel', 2, '–'], ['p21', 'seite', 21, '0 %']]);
  c.heatmapToggleRow('2');
  assert.deepEqual(c.erzaehlprofilRows().map(r => r.key), ['1', '2']);
  assert.equal(c.erzaehlprofilHasColumn('zeit'), false, 'leere Spalte entfällt');
  assert.deepEqual(card(grid(GRID_OPEN_MAX_PAGES + 1))._erzaehlprofilDefaultExpanded(), {}, 'grosses Buch startet zugeklappt');
});

test('Lücke als Idee: am ersten Abschnitt der Strecke', () => {
  const spec = card({}).erzaehlprofilIdeeSpec({ chapter_id: 2, kapitel: 'B', n: 6, words: 9000, vonPageId: 21, von: 'S1', bis: 'S6' });
  assert.equal(spec.kind, 'narrative_profile');
  assert.equal(spec.pageId, 21);
  assert.match(spec.text, /«S1».*S6/);
});

test('Partial nutzt die Gruppen', () => {
  const html = readFileSync(new URL('../../public/partials/erzaehlprofil.html', import.meta.url), 'utf8');
  assert.match(html, /erzaehlprofilDeviationGroups\(\)/);
});
