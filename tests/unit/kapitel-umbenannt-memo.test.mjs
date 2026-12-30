// Umbenennen ändert `nav.tree`/`nav.pages` an Ort und Stelle; Karten-Memos, die
// Namen oder Struktur daraus ziehen, müssen an der Baum-Revision hängen
// (`_treeRev`, book/tree/build.js#_bumpTreeRev), sonst zeigen sie den alten Namen.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const nav = { selectedBookId: '3', tree: [], pages: [] };
const cards = {};
globalThis.Alpine = { store: (n) => (n === 'nav' ? nav : {}), data: (n, f) => { cards[n] = f; } };
const app = { t: (k) => k, $store: { nav }, _treeRev: 1, _chapterLabelMap: new Map() };
globalThis.__app = app;
beforeEach(() => {
  nav.tree = [{ type: 'chapter', id: 1, name: 'Alt', pages: [] }, { type: 'chapter', id: 2, name: 'Kind', parent_id: null, pages: [] }];
  nav.pages = [{ id: 7, name: 'S-alt', chapter_id: 1 }];
});
const rename = () => { nav.tree[0].name = 'Neu'; nav.pages[0].name = 'S-neu'; app._treeRev++; app._chapterLabelMap = new Map(); };

const { registerSzenenCard } = await import('../../public/js/cards/szenen-card.js');
const { bogenMethods } = await import('../../public/js/figur-werkstatt/bogen.js');
const { strukturMethods } = await import('../../public/js/book/struktur.js');
const { titelwerkstattMethods } = await import('../../public/js/book/titelwerkstatt.js');
const { outlineMethods } = await import('../../public/js/book/motiv/outline.js');
const { detailMethods } = await import('../../public/js/book/motiv/detail.js');
const { bandMethods } = await import('../../public/js/book/motiv/band.js');
const { memoMethods } = await import('../../public/js/cards/card-memo.js');
registerSzenenCard();

test('Szenen-Karte', () => {
  const c = cards.szenenCard();
  assert.equal(c.kapitelLabel(1), 'Alt');
  rename();
  assert.equal(c.kapitelLabel(1), 'Neu');
});

test('Figurenbogen: Spaltenkopf und offenes Detail', () => {
  const c = { ...memoMethods, ...bogenMethods, $store: { nav }, selectedDraftId: 4, arcOccCache: {}, activeArcDetailKey: 'want:1', arc: { kerne: [], drafts: [] } };
  assert.equal(c.arcActiveDetail().chapterName, 'Alt');
  rename();
  assert.equal(c.arcChapters()[0].name, 'Neu');
  assert.equal(c.arcActiveDetail().chapterName, 'Neu');
});

test('Struktur- und Titel-Werkstatt: Kapitel- und Abschnittsname', () => {
  const s = { ...strukturMethods, strukturPageMap: {}, strukturChecks: {}, strukturBookTextsorte: '', _strukturRev: 0 };
  const w = { ...titelwerkstattMethods, twPages: {}, _twRev: 0, twFilterSuche: 's-neu', twFilterKapitel: '' };
  assert.equal(s.strukturRows()[0].chapter, 'Alt');
  assert.equal(w.twFilteredRows().length, 0);
  rename();
  assert.deepEqual([s.strukturRows()[0].chapter, s.strukturRows()[0].name], ['Neu', 'S-neu']);
  assert.equal(w.twFilteredRows().length, 1);
});

test('Titel-Werkstatt: Kapitel an Ort und Stelle umgehängt → Filter kennt den neuen Teilbaum', () => {
  nav.pages = [{ id: 7, name: 'S', chapter_id: 2 }];
  const w = { ...titelwerkstattMethods, twPages: {}, _twRev: 0, twFilterSuche: '', twFilterKapitel: '1' };
  assert.equal(w.twFilteredRows().length, 0);
  nav.tree[1].parent_id = 1; app._treeRev++;
  assert.equal(w.twFilteredRows().length, 1);
});

test('Motiv-Werkstatt: Mini-Verlauf und Fundstellen-Kopf', () => {
  const c = { ...memoMethods, ...bandMethods, ...outlineMethods, ...detailMethods, $store: { nav }, occSourceFilter: '',
    motifs: [{ id: 5, occChapters: [{ chapterId: 1, n: 2 }] }], occurrences: [{ chapter_id: 1, chapter_name: 'Alt', source: 'semantic' }] };
  assert.equal(c.motifSpark({ id: 5 })[0].name, 'Alt');
  assert.equal(c.occGroupLabel(c.occGroups()[0]), 'Alt');
  rename();
  assert.equal(c.motifSpark({ id: 5 })[0].name, 'Neu');
  assert.equal(c.occGroupLabel(c.occGroups()[0]), 'Neu');
});

test('Buchorganizer: Längenverteilung', async () => {
  const { viewMethods } = await import('../../public/js/book-organizer/view.js');
  nav.tree.forEach(c => { c.stats = { chars: 500 }; c.parent_id = null; });
  const c = { ...memoMethods, ...viewMethods };
  assert.equal(c.chapterLengthDist()[0].name, 'Alt');
  rename();
  assert.equal(c.chapterLengthDist()[0].name, 'Neu');
});
