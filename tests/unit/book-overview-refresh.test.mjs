// Auffrischen der Buch-Übersicht bei schlechtem Netz, Buchwechsel und stehendem
// Katalog (public/js/book-overview/load.js):
//   * Ein gescheiterter Refresh desselben Buchs behält die Kacheln und zieht nur
//     den Hinweis; beim Buchwechsel dürfen fremde Werte nicht stehen bleiben.
//   * Eine Antwort nach dem Buchwechsel fasst den Katalog nicht an.
//   * Frisch geholte Figuren/Schauplätze/Szenen gehen in den Katalog.
//   * Einträge «nicht mehr im Text» zählen in keiner Kachel, gelten aber als
//     Beleg, dass die Analyse gelaufen ist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOverviewCtx } from './_helpers/book-overview-ctx.mjs';

let failOverview = false;
let failShared = false;
let parts = {};
let onOverview = null;
const bad = { ok: false, status: 404, clone() { return this; }, json: async () => ({ error_code: 'X' }) };
const good = (body) => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('/overview/')) {
    if (onOverview) await onOverview(u);
    return failOverview ? bad : good({ parts });
  }
  if (failShared) return bad;
  if (u.includes('/history/book-stats/')) return good([{ recorded_at: '2026-12-01', chars: 1000 }]);
  if (u.includes('/booksettings/')) return good({ buchtyp: 'roman', goal_target_chars: 90000, daily_goal_chars: 1500 });
  return good([]);
};

const stores = {
  nav: { pages: [], tree: [], selectedBookId: 7 },
  catalog: { figuren: [], orte: [], szenen: [] },
  catalogUi: {},
  jobs: {},
};
const Alpine = { store: (n) => stores[n] || {}, raw: (x) => x };
globalThis.Alpine = Alpine;
globalThis.window = { Alpine, __app: null };

const { bookOverviewMethods } = await import('../../public/js/book-overview.js');
const { initialOverviewState } = await import('../../public/js/book-overview/load.js');
const { figurenMethods } = await import('../../public/js/book/figuren.js');

const makeCtx = () => makeOverviewCtx(bookOverviewMethods, initialOverviewState());

test.beforeEach(() => {
  failOverview = failShared = false;
  onOverview = null;
  stores.nav = { pages: [], tree: [], selectedBookId: 7 };
  stores.catalog = { figuren: [], orte: [], szenen: [] };
  stores.catalogUi = {};
  stores.jobs = {};
  globalThis.window.__app = null;
  parts = {
    coverage: { data: { pct: 40 } }, ideen: { data: { ideen: [{ id: 1 }] } },
    plot: { data: { beats: [{ id: 1 }] } }, bookChat: { data: { count: 2 } },
    lexicon: { data: { mattr: 0.7 } }, recent: { data: [{ page_id: 1 }] },
  };
});

test('gescheiterter Refresh desselben Buchs behält alle Kacheln und zeigt den Hinweis', async () => {
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  assert.equal(ctx.overviewCoverage.pct, 40, 'Vorbedingung');
  failOverview = failShared = true;
  await ctx.loadBookOverview(7, { fresh: true, silent: true });
  assert.deepEqual([...ctx.overviewLoadErrors].sort(), ['overview', 'settings', 'stats']);
  assert.equal(ctx.overviewCoverage?.pct, 40);
  assert.equal(ctx.overviewIdeen?.length, 1);
  assert.equal(ctx.overviewPlot?.beats.length, 1);
  assert.equal(ctx.overviewBookChatSessions, 2);
  assert.equal(ctx.overviewLexiconData?.mattr, 0.7);
  assert.equal(ctx.overviewRecent.length, 1);
  assert.equal(ctx.overviewStats.length, 1);
  assert.equal(ctx.overviewGoalTargetChars, 90000);
  assert.equal(ctx.overviewDailyGoalChars, 1500);
  assert.equal(ctx.overviewBuchtyp, 'roman');
});

test('ausgefallener Einzelteil behält nur seinen alten Stand, die übrigen werden neu', async () => {
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  parts = { ...parts, coverage: { error: true }, plot: { error: true }, bookChat: { data: { count: 3 } }, ideen: { forbidden: true } };
  await ctx.loadBookOverview(7, { fresh: true });
  assert.equal(ctx.overviewCoverage?.pct, 40);
  assert.equal(ctx.overviewPlot?.beats.length, 1, 'auch ein stiller Teil');
  assert.equal(ctx.overviewBookChatSessions, 3);
  assert.equal(ctx.overviewIdeen, null, 'entzogenes Recht ist kein Ladefehler');
});

test('gescheiterter Load nach Buchwechsel zeigt nichts vom alten Buch', async () => {
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  stores.nav.selectedBookId = 8;
  failOverview = failShared = true;
  await ctx.loadBookOverview(8);
  assert.equal(ctx.overviewCoverage, null);
  assert.deepEqual(ctx.overviewStats, []);
  assert.equal(ctx.overviewGoalTargetChars, null);
});

test('Antwort nach dem Buchwechsel schreibt weder Kacheln noch Katalog', async () => {
  parts.orte = { data: { orte: [{ id: 'loc_1', name: 'Markt', kapitel: [] }] } };
  onOverview = () => { stores.nav.selectedBookId = 8; };
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  assert.deepEqual(stores.catalog.orte, []);
  assert.deepEqual(ctx.overviewOrte, []);
  assert.equal(ctx.overviewLoading, false);
});

test('A→B→A: die überholte erste Antwort gewinnt nicht gegen die zweite', async () => {
  let release;
  const slow = new Promise(r => { release = r; });
  let n = 0;
  onOverview = async () => { if (n++ === 0) { const old = parts; await slow; parts = old; } };
  const ctx = makeCtx();
  const first = ctx.loadBookOverview(7);
  await ctx.loadBookOverview(8);
  parts = { coverage: { data: { pct: 90 } } };
  await ctx.loadBookOverview(7);
  parts = { coverage: { data: { pct: 10 } } };
  release();
  await first;
  assert.equal(ctx.overviewCoverage.pct, 90);
});

test('Refresh zieht Figuren, Schauplätze und Szenen im Katalog nach', async () => {
  stores.catalog.figuren = [{ id: 'fig_1', name: 'Alt' }];
  stores.catalog.orte = [{ id: 'loc_1', name: 'Alt' }];
  stores.catalog.szenen = [{ id: 's1', titel: 'Alt' }];
  let fallback = 0;
  globalThis.window.__app = {
    $store: stores, _figurLookupIndex: {}, _refreshZeitstrahlFallback() { fallback++; },
    applyFigurenList: figurenMethods.applyFigurenList,
  };
  parts.figuren = { data: { figuren: [{ id: 'fig_1', name: 'Neu', typ: 'quatsch' }] } };
  parts.orte = { data: { orte: [{ id: 'loc_1', name: 'Neu' }], updated_at: 'T1' } };
  parts.szenen = { data: { szenen: [{ id: 's1', titel: 'Neu' }], updated_at: 'T2' } };
  const ctx = makeCtx();
  await ctx.loadBookOverview(7, { fresh: true });
  assert.equal(stores.catalog.figuren[0].name, 'Neu');
  assert.equal(stores.catalog.figuren[0].typ, 'andere', 'gleiche Bereinigung wie loadFiguren');
  assert.equal(globalThis.window.__app._figurLookupIndex, null);
  assert.equal(fallback, 1);
  assert.equal(stores.catalog.orte[0].name, 'Neu');
  assert.equal(stores.catalogUi.orteUpdatedAt, 'T1');
  assert.equal(stores.catalog.szenen[0].titel, 'Neu');
  assert.equal(stores.catalogUi.szenenUpdatedAt, 'T2');
});

test('Katalog während des Requests geändert: die ältere Antwort überschreibt ihn nicht', async () => {
  stores.catalog.orte = [{ id: 'loc_1', name: 'Alt' }];
  parts.orte = { data: { orte: [{ id: 'loc_1', name: 'Alt' }] } };
  onOverview = () => { stores.catalog.orte = [{ id: 'loc_1', name: 'Umbenannt' }]; };
  await makeCtx().loadBookOverview(7, { fresh: true });
  assert.equal(stores.catalog.orte[0].name, 'Umbenannt');
});

test('nicht mehr im Text stehende Figuren und Schauplätze zählen nicht, belegen aber die Analyse', async () => {
  stores.nav.pages = [{ id: 1 }];
  parts.figuren = { data: { figuren: [{ id: 'fig_1', name: 'Weg', stale: 1 }] } };
  parts.orte = { data: { orte: [{ id: 'loc_1', name: 'Weg', stale: 1 }] } };
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  assert.deepEqual(ctx.overviewFiguren, []);
  assert.deepEqual(ctx.overviewOrte, []);
  assert.equal(ctx.overviewNeedsAnalysis(), false);
});

test('gelaufene Komplettanalyse ohne Fund: kein Aufruf zur Analyse', async () => {
  stores.nav.pages = [{ id: 1 }];
  const ctx = makeCtx();
  await ctx.loadBookOverview(7);
  assert.equal(ctx.overviewNeedsAnalysis(), true, 'Vorbedingung');
  stores.jobs.alleAktualisierenLastRunAt = '2026-12-01T00:00:00Z';
  assert.equal(ctx.overviewNeedsAnalysis(), false);
});

test('leeres Buch nur, wenn der Baum zu diesem Buch gehört', () => {
  const ctx = makeCtx();
  globalThis.window.__app = { _treeBookId: null };
  assert.equal(ctx.overviewIsEmptyBook(), false, 'gescheiterter Baum ist kein leeres Buch');
  globalThis.window.__app = { _treeBookId: 7 };
  assert.equal(ctx.overviewIsEmptyBook(), true);
});

test('Hintergrund-Abgleich räumt den Hinweis der nachgeladenen Teile', async () => {
  const ctx = makeCtx();
  Object.assign(ctx, { overviewBookId: 7, overviewLoadErrors: ['stats', 'coverage', 'heat'] });
  await ctx._reloadStatsTiles(7, [], { tokEsts: {} });
  assert.deepEqual(ctx.overviewLoadErrors, ['heat']);
});

test('Antwort aus der Offline-Ablage dreht weder Kacheln noch Katalog zurück', async () => {
  const ctx = makeCtx();
  parts.orte = { data: { orte: [{ id: 1, name: 'neu' }] } };
  await ctx.loadBookOverview(7);
  assert.equal(stores.catalog.orte[0].name, 'neu', 'Vorbedingung');
  const nav0 = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const saved = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).includes('/overview/')
    ? good({ fallback: true, parts: { ...parts, coverage: { data: { pct: 5 } }, orte: { data: { orte: [{ id: 1, name: 'alt' }] } } } })
    : saved(url));
  try {
    await ctx.loadBookOverview(7, { fresh: true, silent: true });
    assert.equal(ctx.overviewCoverage.pct, 40);
    assert.equal(ctx.overviewOrte[0].name, 'neu');
    assert.equal(stores.catalog.orte[0].name, 'neu');
    assert.ok(ctx.overviewLoadErrors.includes('overview'), 'mit Netz (Server zu langsam) steht der Hinweis');
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    await ctx.loadBookOverview(7, { fresh: true });
    assert.deepEqual([...ctx.overviewLoadErrors], [], 'offline ist das kein Ladefehler');
    assert.equal(ctx.overviewCoverage.pct, 40);

    // Der erste Load war ganz ausgefallen: es gibt nichts zu schützen, die Ablage füllt.
    const leer = makeCtx();
    leer.overviewDataBookId = 7;
    await leer.loadBookOverview(7, { fresh: true });
    assert.equal(leer.overviewCoverage?.pct, 5);

    // Erstes Öffnen ohne Netz: die Ablage füllt die Kacheln, ein geladener Katalog gewinnt.
    const frisch = makeCtx();
    await frisch.loadBookOverview(7, { fresh: true });
    assert.equal(frisch.overviewCoverage.pct, 5);
    assert.equal(frisch.overviewOrte[0].name, 'neu');
    assert.equal(stores.catalog.orte[0].name, 'neu');
  } finally { globalThis.fetch = saved; Object.defineProperty(globalThis, 'navigator', nav0); }
});

test('Katalog während des Loads geleert (Klick auf den Titel): die Antwort füllt ihn trotzdem', async () => {
  const ctx = makeCtx();
  parts.orte = { data: { orte: [{ id: 1, name: 'Ort' }] } };
  onOverview = async () => { stores.catalog.orte = []; };
  await ctx.loadBookOverview(7);
  assert.equal(stores.catalog.orte.length, 1);
});
