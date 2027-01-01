// Tab-Rückkehr nach >30 s (card-lifecycle.js «wake»): liefert der Server
// denselben Stand, weisen Seitenbaum und Figuren-Nachlader nichts neu zu. Jede
// neue Identität wertet sonst alle Zeilen der Figurenkarte neu aus — bei 571
// Figuren rund eine Sekunde Main-Thread, im Reiter «Präsenz» mehrere.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeLoadCtx, serverTree } from './_helpers/tree-load-ctx.mjs';
import { treeStatsMethods } from '../../public/js/book/tree/stats.js';
import { figurenRelCheckMethods, figurenRelCheckState } from '../../public/js/book/figuren-relcheck.js';
import { figurenSchulwegMethods } from '../../public/js/book/figuren-schulweg.js';
import { figurenStationenMethods } from '../../public/js/book/figuren-stationen.js';
import { plotBacklinkMethods } from '../../public/js/book/plot-backlinks.js';

const prevFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = prevFetch; });

function serve(body) {
  globalThis.fetch = async () => ({
    ok: true, status: 200, headers: { get: () => 'application/json' },
    json: async () => structuredClone(body), text: async () => JSON.stringify(body),
  });
}

function treeCtx() {
  const ctx = makeLoadCtx({ tokEsts: { 1: { words: 5, chars: 9, tok: 3 } } });
  // Echte Seitenbaum-Statistik: sie schreibt eigene Felder in place an die Kapitel.
  ctx._refreshChapterStats = treeStatsMethods._refreshChapterStats;
  ctx._buildTreeFromResponse(serverTree([{ id: 1 }, { id: 2 }]), '3');
  ctx._treeBookId = '3';
  return ctx;
}
const ids = (c) => [c.$store.nav.pages, c.$store.nav.tree, c._chapterLabelMap, c._chapterIdOrderMap, c._pageIdOrderMap];

test('Baum: gleiche Antwort lässt Baum, Abschnitte und Indexe stehen', () => {
  const ctx = treeCtx();
  const before = ids(ctx);
  ctx._buildTreeFromResponse({ ...serverTree([{ id: 1 }, { id: 2 }]), order_updated_at: 'neu' }, '3');
  ids(ctx).forEach((v, i) => assert.equal(v, before[i], 'Identität ' + i));
  assert.equal(ctx._treeStructureAt, 'neu');
});

test('Baum: geänderter Abschnitt, lokal abweichender Baum und Buchwechsel bauen neu', () => {
  let ctx = treeCtx(); let before = ctx.$store.nav.tree;
  ctx._buildTreeFromResponse(serverTree([{ id: 1 }, { id: 2, updated_at: 'x' }]), '3');
  assert.notEqual(ctx.$store.nav.tree, before);
  assert.equal(ctx.$store.nav.pages[1].updated_at, 'x');

  // Offline umbenannt (Overlay in place), Server kennt den Namen (noch) nicht.
  ctx = treeCtx(); before = ctx.$store.nav.tree;
  before[0].name = 'lokal';
  ctx._buildTreeFromResponse(serverTree([{ id: 1 }, { id: 2 }]), '3');
  assert.equal(ctx.$store.nav.tree[0].name, 'K10');

  ctx = treeCtx(); before = ctx.$store.nav.tree;
  ctx._buildTreeFromResponse(serverTree([{ id: 1 }, { id: 2 }]), '4');
  assert.notEqual(ctx.$store.nav.tree, before);
});

const LOADERS = [
  ['Beziehungsprüfung', figurenRelCheckMethods, 'loadFigurenRelCheck', 'figurenRelCheck',
    { conflicts: [{ rule: 'r', sources: ['relation:1'] }], dismissed: [], mainCount: 1, edges: [] }, { mainCount: 2 }],
  ['Schulwege', figurenSchulwegMethods, 'loadFigurenSchulwege', 'figurSchulData', { wege: { f1: [1] } }, { wege: {} }],
  ['Stationen', figurenStationenMethods, 'loadFigurenStationen', 'figurStationenData', { berufe: { f1: [1] } }, { berufe: {} }],
  ['Plot-Verweise', plotBacklinkMethods, 'loadPlotBacklinks', 'plotBacklinks', { links: { f1: [{ id: 1 }] } }, { links: {} }],
];

for (const [name, methods, load, field, body, changed] of LOADERS) {
  test(`${name}: gleiche Antwort behält Daten und Memos, geänderte ersetzt`, async () => {
    const store = { selectedBookId: '3' };
    globalThis.window = { ...(globalThis.window || {}) };
    globalThis.Alpine = window.Alpine = { store: () => store };
    const ctx = { ...figurenRelCheckState(), ...methods, _memos: {} };
    serve(body);
    await ctx[load]('figure');
    const data = ctx[field]; const memos = ctx._memos;
    assert.ok(data);
    await ctx[load]('figure');
    assert.equal(ctx[field], data);
    assert.equal(ctx._memos, memos);
    serve({ ...body, ...changed });
    await ctx[load]('figure');
    assert.notEqual(ctx[field], data);
  });
}
