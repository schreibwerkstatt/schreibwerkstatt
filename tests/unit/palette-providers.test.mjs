// Such-Provider der Command-Palette (public/js/cards/palette-providers.js) und
// der geteilte Treffer-Sprung (search-hit.js): Prefix-Routing, Legende,
// Sprungziele, Nachladen nach Fehler, Volltext-Cache je Palettenöffnung.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROVIDERS, PALETTE_LEGEND, parseQuery, ensureLoaded, mixFulltextHits, fulltextQuery, FULLTEXT_OTHER_KINDS,
} from '../../public/js/cards/palette-providers.js';
import { buildPaletteSections } from '../../public/js/cards/palette-sections.js';
import { activateSearchHit, crossBookHash } from '../../public/js/cards/search-hit.js';

const nav = { selectedBookId: 1, tree: [], pages: [] };
globalThis.Alpine = { store: () => nav };
const t = (k) => k;
const provider = (key) => PROVIDERS.find(p => p.key === key);

test('parseQuery erkennt jedes Provider-Prefix und den Befehls-Modus', () => {
  assert.deepEqual(parseQuery('  '), { mode: 'all', q: '' });
  assert.deepEqual(parseQuery('> neu'), { mode: 'commands', q: 'neu' });
  for (const p of PROVIDERS) {
    const r = parseQuery(p.prefix + ' foo');
    assert.equal(r.mode, 'provider');
    assert.equal(r.provider, p);
    assert.equal(r.q, 'foo');
  }
  assert.deepEqual(parseQuery('foo'), { mode: 'all', q: 'foo' });
});

test('Legende listet Befehle + jedes Provider-Prefix genau einmal', () => {
  const prefixes = PALETTE_LEGEND.map(r => r.prefix);
  assert.deepEqual(prefixes, ['>', ...PROVIDERS.map(p => p.prefix)]);
  assert.equal(new Set(prefixes).size, prefixes.length);
  assert.ok(PALETTE_LEGEND.every(r => r.labelKey.startsWith('palette.legend.')));
});

test('Kapitel-Treffer springen über openChapterById (Ziel jeder Kapitel-Referenz)', () => {
  nav.tree = [{ type: 'chapter', id: 7, name: 'Anfang', pages: [{ id: 1 }] }];
  const [item] = provider('chapters').search({}, 'anf', t);
  const calls = [];
  item.run({ openChapterById: (id) => calls.push(id) });
  assert.deepEqual(calls, [7]);
});

test('Szenen ohne id erscheinen nicht (wären nicht anspringbar)', () => {
  const root = { $store: { catalog: { szenen: [{ titel: 'Ohne Id' }, { id: 3, titel: 'Mit Id' }] } } };
  const items = provider('szenen').search(root, 'id', t);
  assert.deepEqual(items.map(i => i.key), ['szene:3']);
});

test('ensureLoaded: nach einem Fehler lädt der nächste Aufruf erneut, nach Erfolg nicht', async () => {
  nav.selectedBookId = 42;
  const list = [];
  let runs = 0;
  const flush = () => new Promise(r => setTimeout(r, 0));
  ensureLoaded('test-src', () => list, () => { runs++; return Promise.reject(new Error('net')); });
  await flush();
  ensureLoaded('test-src', () => list, () => { runs++; return Promise.resolve(); });
  await flush();
  ensureLoaded('test-src', () => list, () => { runs++; return Promise.resolve(); });
  await flush();
  assert.equal(runs, 2);
  nav.selectedBookId = 1;
});

test('ensureLoaded: ein Lader, der seinen Fehler selbst fängt (resolve false), zählt nicht als geladen', async () => {
  // loadFiguren/loadOrte/loadSzenen/_reloadZeitstrahl fangen ihre Fehler und
  // lösen trotzdem auf — sie melden den Fehlschlag mit `false`.
  nav.selectedBookId = 43;
  const list = [];
  let runs = 0;
  const flush = () => new Promise(r => setTimeout(r, 0));
  ensureLoaded('test-src-caught', () => list, () => { runs++; return Promise.resolve(false); });
  await flush();
  ensureLoaded('test-src-caught', () => list, () => { runs++; return Promise.resolve(); });
  await flush();
  ensureLoaded('test-src-caught', () => list, () => { runs++; return Promise.resolve(); });
  await flush();
  assert.equal(runs, 2);
  nav.selectedBookId = 1;
});

test('Werkstatt-Figuren: HTTP-Fehler beim Nachladen zählt nicht als geladen', async () => {
  nav.selectedBookId = 44;
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: false, status: 500, json: async () => ({}) }; };
  const flush = () => new Promise(r => setTimeout(r, 0));
  const root = { $store: { nav: { werkstattDrafts: [] }, catalog: { figuren: [] } } };
  try {
    provider('figuren').prepare(root);
    await flush();
    provider('figuren').prepare(root);
    await flush();
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = realFetch;
    nav.selectedBookId = 1;
  }
});

test('fulltextQuery: welche Anfrage die Volltextsuche zur Eingabe stellt', () => {
  assert.equal(fulltextQuery(''), '');
  assert.equal(fulltextQuery('ab'), '');        // Mix-Modus erst ab mixMinLength
  assert.equal(fulltextQuery('abc'), 'abc');
  assert.equal(fulltextQuery('abc  '), 'abc');
  assert.equal(fulltextQuery('?a'), '');        // Prefix-Modus erst ab 2 Zeichen
  assert.equal(fulltextQuery('? ab '), 'ab');
  assert.equal(fulltextQuery('#abc'), '');      // anderer Provider
  assert.equal(fulltextQuery('>abc'), '');
});

test('Volltext: isPending gilt nur für die Anfrage, zu der sie läuft', () => {
  const ft = provider('fulltext');
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  try {
    ft.search({}, 'abcd', t);
    assert.equal(ft.isPending('abcd', 1), true);
    assert.equal(ft.isPending('ab', 1), false);
    assert.equal(ft.isPending('abcd', 2), false);
  } finally {
    ft.cancel();
    globalThis.fetch = realFetch;
  }
});

test('Volltext: Server- und Netzfehler sind kein «Keine Treffer»', async () => {
  const ft = provider('fulltext');
  const realFetch = globalThis.fetch;
  const realDispatch = globalThis.window?.dispatchEvent;
  globalThis.window = globalThis.window || {};
  const hadWindow = !!realDispatch;
  globalThis.window.dispatchEvent = () => true;
  globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(n) { this.type = n; } };
  const wait = () => new Promise(r => setTimeout(r, 260));
  try {
    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
    ft.search({}, 'fehler', t);
    await wait();
    assert.equal(ft.hasError('fehler', 1), true);
    assert.deepEqual(ft.search({}, 'fehler', t), []);
    globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    ft.search({}, 'netz', t);
    await wait();
    assert.equal(ft.hasError('netz', 1), true);
    assert.equal(ft.hasError('fehler', 1), false);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ hits: [] }) });
    ft.search({}, 'leer', t);
    await wait();
    assert.equal(ft.hasError('leer', 1), false);
  } finally {
    ft.cancel();
    globalThis.fetch = realFetch;
    if (hadWindow) globalThis.window.dispatchEvent = realDispatch;
  }
});

test('Volltext: Mix-Modus erst ab mixMinLength, cancel leert den Cache', () => {
  const ft = provider('fulltext');
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  try {
    const build = (query) => buildPaletteSections({
      query, ctx: { selectedBookId: 1, pages: [], bookRole: 'owner', buchtyp: 'roman', cloudModelEffective: true, config: {} },
      devMode: false, recentFeatureKeys: [], recentPageIds: [], t, root: {}, providers: [ft],
    });
    build('ab');
    assert.equal(ft.isPending(), false);
    build('abc');
    assert.equal(ft.isPending(), true);
    ft._cache = { key: 'abc|1', items: [{ kind: 'page', entity_id: 5, title: 'X' }] };
    ft._wantKey = '';
    assert.equal(ft.search({}, 'abc', t).length, 1);
    ft.cancel();
    assert.equal(ft.isPending(), false);
    assert.equal(ft._cache.key, '');
  } finally {
    ft.cancel();
    globalThis.fetch = realFetch;
  }
});

test('Volltext: beim Weitertippen bleiben die bisherigen Treffer stehen, bis die Antwort da ist', () => {
  const ft = provider('fulltext');
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  const cached = (key, extra = {}) => ({ key, items: [{ kind: 'page', entity_id: 5, title: 'X' }], more: true, error: false, ...extra });
  try {
    for (const q of ['dass s', 'das']) {           // weitergetippt, zurückgelöscht
      ft._cache = cached('dass|1');
      const items = ft.search({}, q, t);
      assert.deepEqual(items.map(i => i.key), ['fts:page:5', 'fts:all'], q);
      assert.equal(ft.isPending(q, 1), true);
      // Rang und Anfrage im Log gehören zusammen: die Anfrage, die ihn ergab.
      assert.equal(items[0].searchLog.q, 'dass');
      // «Alle Treffer» sucht, was im Feld steht.
      const calls = [];
      items.at(-1).run({ openSearchWithQuery: (x) => calls.push(x) });
      assert.deepEqual(calls, [q]);
    }
    // Andere Eingabe, anderes Buch, fehlgeschlagene Suche: nichts Altes zeigen.
    ft._cache = cached('dass|1');
    assert.deepEqual(ft.search({}, 'haus', t), []);
    ft._cache = cached('dass|2');
    assert.deepEqual(ft.search({}, 'dass s', t), []);
    ft._cache = cached('dass|1', { items: [], error: true });
    assert.deepEqual(ft.search({}, 'dass s', t), []);
  } finally {
    ft.cancel();
    globalThis.fetch = realFetch;
  }
});

test('Volltext: Textstellen behalten ihre Plätze, freie Plätze füllt die andere Gruppe', () => {
  const mk = (kind, n) => Array.from({ length: n }, (_, i) => ({ kind, entity_id: i + 1 }));
  const kinds = (r) => r.hits.map(h => h.kind).join(',');
  // Viele Figuren verdrängen die Abschnitte nicht mehr.
  let r = mixFulltextHits(mk('page', 8), mk('figure', 8));
  assert.equal(kinds(r), 'page,page,page,page,page,figure,figure,figure');
  assert.equal(r.more, true);
  // Wenige Abschnitte → Figuren rücken nach, und umgekehrt.
  r = mixFulltextHits(mk('page', 1), mk('figure', 8));
  assert.equal(r.hits.length, 8);
  assert.equal(r.hits.filter(h => h.kind === 'page').length, 1);
  r = mixFulltextHits(mk('page', 8), mk('figure', 1));
  assert.equal(r.hits.filter(h => h.kind === 'page').length, 7);
  // Alles passt hinein → more nur, wenn der Server weitere meldet.
  assert.equal(mixFulltextHits(mk('page', 3), mk('idea', 2)).more, false);
  assert.equal(mixFulltextHits(mk('page', 3), [], { textMore: true }).more, true);
});

test('Volltext: «Alle Treffer» erscheint nur bei more und öffnet die Suche mit der Anfrage', () => {
  const ft = provider('fulltext');
  try {
    ft._cache = { key: 'anna|1', items: [{ kind: 'page', entity_id: 5, title: 'X' }], more: false };
    assert.deepEqual(ft.search({}, 'anna', t).map(i => i.key), ['fts:page:5']);
    ft._cache.more = true;
    const items = ft.search({}, 'anna', t);
    assert.equal(items.at(-1).key, 'fts:all');
    const calls = [];
    items.at(-1).run({ openSearchWithQuery: (q, kinds) => calls.push([q, kinds]) });
    assert.equal(calls[0][0], 'anna');
    assert.ok(calls[0][1].includes('page') && calls[0][1].includes('figure'));
  } finally {
    ft.cancel();
  }
});

test('Volltext: Ideen, Recherche und Beats tragen ihre Stufen-Plakette, andere Arten nicht', () => {
  const ft = provider('fulltext');
  try {
    ft._cache = { key: 'urs|1', items: [
      { kind: 'idea', entity_id: 3, title: 'Urs', status: 'erledigt' },
      { kind: 'research', entity_id: 5, title: 'Urs', status: 'offen', archived: true },
      { kind: 'beat', entity_id: 6, title: 'Urs', status: 'im_buch' },
      { kind: 'figure', entity_id: 4, title: 'Urs' },
    ], more: false };
    assert.deepEqual(ft.search({}, 'urs', t).map(i => i.stage), [
      { stage: 'erledigt', labelKey: 'ideen.status.erledigt', archived: false },
      { stage: 'offen', labelKey: 'recherche.status.offen', archived: true },
      { stage: 'im_buch', labelKey: 'plot.status.im_buch', archived: false },
      null,
    ]);
    assert.ok(FULLTEXT_OTHER_KINDS.includes('research') && FULLTEXT_OTHER_KINDS.includes('beat'));
  } finally {
    ft.cancel();
  }
});

test('Volltext: übrige Arten fragen mit closed_last, Textstellen ohne', () => {
  const ft = provider('fulltext');
  const realFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = (u) => { urls.push(String(u)); return new Promise(() => {}); };
  return new Promise((resolve, reject) => {
    ft.search({}, 'urs', t);
    setTimeout(() => {
      try {
        const other = urls.find(u => u.includes('idea'));
        const text = urls.find(u => u.includes('kind=page'));
        assert.ok(other.includes('closed_last=1'));
        assert.ok(!text.includes('closed_last'));
        resolve();
      } catch (e) { reject(e); } finally { ft.cancel(); globalThis.fetch = realFetch; }
    }, 260);
  });
});

test('crossBookHash: nur für Treffer aus einem anderen Buch, Figuren per nav_id', () => {
  assert.equal(crossBookHash({ kind: 'page', book_id: '1', entity_id: 5 }, 1), null);
  assert.equal(crossBookHash({ kind: 'page', book_id: '2', entity_id: 5 }, 1), '#book/2/page/5');
  assert.equal(crossBookHash({ kind: 'figure', book_id: '2', entity_id: 9, nav_id: 'fig_a' }, 1), '#book/2/figur/fig_a');
  assert.equal(crossBookHash({ kind: 'idea', book_id: '2', entity_id: 9 }, 1), null);
});

test('activateSearchHit: Kapitel → openChapterById, Idee → Ideen-Board ohne Zu-Toggle', async () => {
  const calls = [];
  const root = {
    openChapterById: (id) => calls.push(['chapter', id]),
    gotoPageById: (id, o) => calls.push(['page', id, o?.snippet]),
    toggleIdeenBoardCard: () => calls.push(['toggleIdeen']),
    _scrollToCardByKey: (k) => calls.push(['scroll', k]),
    showIdeenBoardCard: false,
  };
  await activateSearchHit(root, { kind: 'chapter', book_id: '1', entity_id: '4' });
  await activateSearchHit(root, { kind: 'page', book_id: '1', entity_id: 8, snippet: 's' });
  await activateSearchHit(root, { kind: 'idea', book_id: '1', entity_id: 3 });
  root.showIdeenBoardCard = true;
  await activateSearchHit(root, { kind: 'idea', book_id: '1', entity_id: 3 });
  assert.deepEqual(calls, [
    ['chapter', '4'], ['page', 8, 's'], ['toggleIdeen'], ['scroll', 'ideenBoard'],
  ]);
});

test('activateSearchHit: Beat → Plot-Permalink per Hash (auch im fremden Buch)', async () => {
  const realLocation = globalThis.location;
  globalThis.location = { hash: '' };
  try {
    await activateSearchHit({}, { kind: 'beat', book_id: '1', entity_id: 42 });
    assert.equal(globalThis.location.hash, '#book/1/plot/42');
    await activateSearchHit({}, { kind: 'beat', book_id: '7', entity_id: 9 });
    assert.equal(globalThis.location.hash, '#book/7/plot/9');
  } finally {
    globalThis.location = realLocation;
  }
});
