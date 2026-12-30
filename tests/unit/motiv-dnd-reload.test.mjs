// Umsortieren im Motiv-Baum (public/js/book/motiv/dnd.js) gegen einen stillen
// Abgleich, der schon unterwegs ist: seine Antwort kennt die neue Reihenfolge
// nicht und darf sie nicht zurückdrehen.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';

globalThis.window = globalThis;
const nav = { selectedBookId: 5, tree: [] };
globalThis.Alpine = { store: (n) => (n === 'nav' ? nav : {}) };
globalThis.__app = { t: (k) => k, loadFiguren() {} };
let fetchImpl;
globalThis.fetch = async (url, opts = {}) => fetchImpl(String(url), opts);
const okJson = (body) => ({ ok: true, status: 200, json: async () => body, clone() { return this; } });

const dnd = Object.values(await import('../../public/js/book/motiv/dnd.js')).find(v => v?.onThemeSortEnd);
const life = Object.values(await import('../../public/js/book/motiv/lifecycle.js')).find(v => v?.loadBoard);

const noop = () => {};
const pos = (list) => list.map((x, position) => ({ ...x, position }));
// Server-Attrappe: hält die Reihenfolge; GET und PUT warten auf ihre Freigabe.
function setup({ themes = [], motifs = [] }) {
  const server = { themes: structuredClone(themes), motifs: structuredClone(motifs) };
  const gates = {};
  const wait = (k) => new Promise((r) => { gates[k] = r; });
  const get = wait('get'); const put = wait('put');
  let gets = 0;
  fetchImpl = async (url, opts) => {
    if (opts.method === 'PUT') {
      await put;
      const { order } = JSON.parse(opts.body);
      const key = url.includes('themes') ? 'themes' : 'motifs';
      // Der Server stempelt updated_at: ein blosser Datenvergleich hielte den Stand für fremd.
      server[key] = order.map((id, position) => ({ ...server[key].find(x => x.id === id), position, updated_at: 'neu' }));
      return okJson({});
    }
    const snap = structuredClone(server);
    if (++gets === 1) await get;
    return okJson({ ...snap, relations: [], layout: {} });
  };
  const c = {
    ...life, ...dnd, $store: { nav, catalog: { figuren: [1] } }, $nextTick: noop,
    themes: structuredClone(themes), motifs: structuredClone(motifs), relations: [], _savedPositions: {}, embedIndexStale: false,
    _themeOrder() { return this.themes.map(t => t.id); }, _motifOrder() { return this.motifs.map(m => m.id); },
    motivTreeDraggable: () => true, motivGroups() { return [{ key: 'none', motifs: this.motifs }]; },
    _pushUndo: noop, _memos: {}, _bandOccGen: 0,
    _reconcileThemeBuffers: noop, loadBrainstormRuns: noop, loadMotifChecks: noop, loadConsistencyRuns: noop,
    loadIdeaBacklinks: noop, renderMotivGraph: noop,
  };
  return { c, gates, gets: () => gets };
}
const dropEvt = (key, ids) => {
  const children = ids.map(id => ({ dataset: { [key]: String(id) }, nodeType: 1 }));
  const to = { dataset: { group: '' }, children, insertBefore: noop, removeChild: noop, appendChild: noop, querySelectorAll: () => children };
  return { oldIndex: 1, newIndex: 0, from: to, to, item: children[0] };
};
const rows = [{ id: 1, theme_id: null }, { id: 2, theme_id: null }];

for (const [was, key, attr, run] of [
  ['Themen', 'themes', 'themeId', (c, e) => c.onThemeSortEnd(e)],
  ['Motive', 'motifs', 'motifId', (c, e) => c.onMotifSortEnd(e)],
]) {
  for (const erst of ['get', 'put']) {
    test(`${was} umsortiert, während ein stiller Abgleich lädt (${erst} zuerst fertig): die neue Reihenfolge bleibt`, async () => {
      const { c, gates } = setup({ [key]: pos(rows) });
      const load = c.loadBoard({ silent: true });
      const save = run(c, dropEvt(attr, [2, 1]));
      gates[erst]();
      await (erst === 'get' ? load : save);
      gates.get(); gates.put();
      await Promise.all([load, save]);
      assert.equal(c.errorMessage || '', '');
      assert.deepEqual(c[key].map(t => t.id), [2, 1]);
      assert.deepEqual(c[key].map(t => t.position), [0, 1]);
    });
  }

  test(`${was} umsortiert ohne laufenden Abgleich: kein Neuladen, offenes Detail bleibt offen`, async () => {
    const { c, gates, gets } = setup({ [key]: pos(rows) });
    c.activeBandDetailKey = 'offen';
    gates.get(); gates.put();
    await run(c, dropEvt(attr, [2, 1]));
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(gets(), 0);
    assert.equal(c.activeBandDetailKey, 'offen');
    assert.deepEqual(c[key].map(t => t.id), [2, 1]);
  });
}

test('Zwei Züge kurz nacheinander: das Speichern des ersten dreht den zweiten nicht zurück', async () => {
  const { c, gates } = setup({ motifs: pos([...rows, { id: 3, theme_id: null }]) });
  gates.get();
  const eins = c.onMotifSortEnd(dropEvt('motifId', [2, 1, 3]));
  const zwei = c.onMotifSortEnd({ ...dropEvt('motifId', [3, 2, 1]) });
  const gesehen = [];
  gates.put();
  await eins; gesehen.push(c.motifs.map(m => m.id));
  await zwei; gesehen.push(c.motifs.map(m => m.id));
  assert.deepEqual(gesehen, [[3, 2, 1], [3, 2, 1]]);
});

test('Themen- und Motiv-Zug überlappen: beide Reihenfolgen bleiben, auch nach einem alten Abgleich', async () => {
  const { c, gates } = setup({ themes: pos(rows), motifs: pos(rows) });
  const load = c.loadBoard({ silent: true });
  gates.get();
  const t = c.onThemeSortEnd(dropEvt('themeId', [2, 1]));
  const m = c.onMotifSortEnd(dropEvt('motifId', [2, 1]));
  await load;
  gates.put();
  await Promise.all([t, m]);
  assert.deepEqual(c.themes.map(x => x.id), [2, 1]);
  assert.deepEqual(c.motifs.map(x => x.id), [2, 1]);
});

test('Zug 1 scheitert erst, nachdem Zug 2 gespeichert ist: Zug 2 bleibt stehen, Fehler sichtbar', async () => {
  for (const [key, attr, run] of [
    ['themes', 'themeId', (c, e) => c.onThemeSortEnd(e)], ['motifs', 'motifId', (c, e) => c.onMotifSortEnd(e)],
  ]) {
    const { c } = setup({ [key]: pos([...rows, { id: 3, theme_id: null }]) });
    let failFirst; let puts = 0; let order = [1, 2, 3];
    const first = new Promise((r) => { failFirst = r; });
    fetchImpl = async (_u, opts) => {
      if (opts.method !== 'PUT') return okJson({ themes: [], motifs: [], relations: [], layout: {}, [key]: order.map((id, position) => ({ id, theme_id: null, position })) });
      if (++puts === 1) { await first; throw new Error('Netz weg'); }
      order = JSON.parse(opts.body).order;
      return okJson({});
    };
    const eins = run(c, dropEvt(attr, [2, 1, 3]));
    await run(c, dropEvt(attr, [3, 2, 1]));
    failFirst();
    await eins;
    assert.deepEqual(c[key].map(x => x.id), [3, 2, 1], key);
    assert.equal(c.errorMessage, 'motiv.error.save');
  }
});

test('Motiv: stilles Laden überholt lautes: Ladeanzeige weg, ein Fehler wird gemeldet', async () => {
  for (const fails of [false, true]) {
    const { c } = setup({ motifs: pos(rows) });
    let release; let n = 0;
    const gate = new Promise((r) => { release = r; });
    fetchImpl = async () => {
      if (++n === 1) await gate;
      else if (fails) throw new Error('Netz weg');
      return okJson({ themes: [], motifs: pos(rows), relations: [], layout: {} });
    };
    const loud = c.loadBoard();
    await c.loadBoard({ silent: true });
    release();
    await loud;
    assert.equal(c.loading, false);
    assert.equal(c.errorMessage || '', fails ? 'motiv.error.load' : '');
  }
});
