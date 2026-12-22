// Schutzregeln der Buch-Übersicht rund um Laden, Fehler und Rechte:
//   * Komplettanalyse-CTA nur, wenn die Analyse-Teile wirklich geladen wurden —
//     ein Ladefehler ist kein „noch nie gelaufen" (der Klick startet einen
//     teuren Lauf).
//   * Ein zweiter Load-Aufruf fürs selbe Buch wartet auf den laufenden
//     (Kartenwechsel-Überblendung zeigt sonst leere Kacheln).
//   * Ohne Schreibrecht kein Stale-Check samt /sync/book (der Server antwortet
//     dort ohnehin 403).
//   * loadDailyProgress verwendet einen gescheiterten Verlaufs-Load nicht wieder.
//   * Diverging-Balken knapp unter dem Median liegen links der Mitte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installOverviewAlpine, setOverviewNav, makeOverviewCtx } from './_helpers/book-overview-ctx.mjs';

let fetchCalls = [];
let fetchDelay = 0;
let failStats = false;
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchCalls.push(u);
  if (fetchDelay) await new Promise(r => setTimeout(r, fetchDelay));
  if (failStats && u.includes('/history/book-stats/')) {
    return { ok: false, status: 404, clone() { return this; }, json: async () => ({}) };
  }
  if (u.includes('/overview/')) return { ok: true, status: 200, json: async () => ({ parts: {} }) };
  if (u.includes('/booksettings/')) return { ok: true, status: 200, json: async () => ({ buchtyp: 'roman' }) };
  if (u.includes('/history/stats-stale/')) return { ok: true, status: 200, json: async () => ({ stale: true }) };
  return { ok: true, status: 200, json: async () => [] };
};

setOverviewNav({ pages: [], tree: [] });
installOverviewAlpine({ catalog: {} });

const { bookOverviewMethods } = await import('../../public/js/book-overview.js');
const { divergingRows } = await import('../../public/js/book-overview/diverging.js');
const { bookscopeMethods } = await import('../../public/js/app/app-view/bookscope.js');

function makeCtx(state = {}) {
  return makeOverviewCtx(bookOverviewMethods, { overviewLoadErrors: [], overviewForbidden: [], ...state });
}

test('Komplett-CTA: ausgefallener Analyse-Teil ist kein „noch nie gelaufen"', () => {
  setOverviewNav({ pages: [{ id: 1 }], tree: [] });
  const base = { overviewFiguren: [], overviewSzenen: [], overviewOrte: [], overviewBuchtyp: 'roman' };
  assert.equal(makeCtx(base).overviewNeedsAnalysis(), true, 'Vorbedingung: leer + geladen → CTA');
  for (const key of ['overview', 'figuren', 'szenen', 'orte']) {
    const ctx = makeCtx({ ...base, overviewLoadErrors: [key] });
    assert.equal(ctx.overviewNeedsAnalysis(), false, `Ladefehler '${key}' darf keine CTA zeigen`);
  }
  // Ein Fehler in einem unbeteiligten Teil ändert nichts.
  assert.equal(makeCtx({ ...base, overviewLoadErrors: ['coverage'] }).overviewNeedsAnalysis(), true);
});

test('loadBookOverview: zweiter Aufruf fürs selbe Buch wartet auf den laufenden Load', async () => {
  setOverviewNav({ pages: [], tree: [] });
  fetchDelay = 20;
  const ctx = makeCtx({ overviewDataBookId: null });
  const first = ctx.loadBookOverview(42);
  await ctx.loadBookOverview(42);
  assert.equal(ctx.overviewDataBookId, 42, 'beim Auflösen des zweiten Aufrufs müssen die Daten stehen');
  await first;
  fetchDelay = 0;
});

test('Stale-Check: ohne Schreibrecht weder stats-stale noch /sync/book', async () => {
  setOverviewNav({
    pages: [{ id: 1, updated_at: '2026-12-01T00:00:00Z' }], tree: [], _treeBookId: 7,
    selectedBookId: 7, showBookOverviewCard: true, canEdit: () => false,
  });
  globalThis.window.Alpine = globalThis.Alpine;
  fetchCalls = [];
  const ctx = makeCtx({ overviewBookId: 7 });
  await ctx._checkBookStatsStaleness(7);
  assert.deepEqual(fetchCalls.filter(u => u.includes('stats-stale') || u.includes('/sync/book')), []);
});

test('loadDailyProgress: gescheiterter Verlaufs-Load wird nicht wiederverwendet', async () => {
  const progress = {
    dailyProgressBookId: 5, dailyProgressSettings: { buchtyp: 'roman' },
    dailyProgressStats: [], dailyProgressFailed: ['stats'],
  };
  const app = { $store: { progress, nav: { selectedBookId: 5 } } };
  fetchCalls = [];
  const res = await bookscopeMethods.loadDailyProgress.call(app, 5, { reuse: true });
  assert.ok(fetchCalls.some(u => u.includes('/history/book-stats/5')), 'Verlauf muss neu geholt werden');
  assert.deepEqual(res.failed, []);
  assert.deepEqual(progress.dailyProgressFailed, []);

  // Erfolgreicher Stand wird weiter wiederverwendet.
  fetchCalls = [];
  await bookscopeMethods.loadDailyProgress.call(app, 5, { reuse: true });
  assert.deepEqual(fetchCalls, []);
});

test('divergingRows: Wert knapp unter dem Median liegt links der Mitte', () => {
  const rows = divergingRows([{ v: 996 }, { v: 1000 }, { v: 3000 }], { valueOf: r => r.v });
  const below = rows[0];
  assert.equal(below.isAbove, false);
  assert.ok(below.barWidthPct > 0);
  assert.ok(below.barLeftPct < 50, `barLeftPct ${below.barLeftPct} muss links der Mitte liegen`);
  assert.equal(below.barLeftPct + below.barWidthPct, 50);

  // Spiegelbild: knapp über dem Median ist „über", auch wenn deltaPct auf 0 rundet.
  const above = divergingRows([{ v: 500 }, { v: 1000 }, { v: 1003 }], { valueOf: r => r.v })[2];
  assert.equal(above.isAbove, true);
  assert.equal(above.barLeftPct, 50);
});
