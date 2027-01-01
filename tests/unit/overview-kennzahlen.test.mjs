// Randfaelle der Schreib-Kacheln (Buch-Uebersicht) und des Kapitel-Dashboards:
// nichts behaupten, was die Zahl nicht hergibt («100 %», «+0 %», ein leeres Buch
// als «unbekannt»), und beim Neuladen keinen guten Stand verlieren.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const nav = { pages: [], tree: [], selectedBookId: 1 };
const catalog = { figuren: [{}], orte: [{}], szenen: [{}] };
const shell = { uiLocale: 'de' };
globalThis.Alpine = { store: (n) => ({ nav, shell, catalog }[n] || {}) };
globalThis.window = globalThis.window || {};
const t = (k, p) => k + (p ? '|' + JSON.stringify(p) : '');
const app = window.__app = { t, tokEsts: {}, treeLoading: false, _treeBookId: 1, _treeRev: 0, kapitelReviewChapterId: '10' };

const { bookOverviewMethods } = await import('../../public/js/book-overview.js');
const { kapitelDashboardMethods } = await import('../../public/js/cards/kapitel-dashboard.js');
const { memoMethods } = await import('../../public/js/cards/card-memo.js');
const { computeTodayRing } = await import('../../public/js/today-ring.js');

const TODAY = '2026-03-31';
function card(stats, live) {
  nav.pages = live == null ? [] : [{ id: 1 }];
  app.tokEsts = live == null ? {} : { 1: { chars: live, words: 0, tok: 0 } };
  return { ...bookOverviewMethods, _memos: {}, overviewStats: stats, overviewToday: TODAY, overviewLoadErrors: [], overviewForbidden: [] };
}
const row = (recorded_at, chars) => ({ recorded_at, chars });

test('Sparkline: Anker ist der letzte Stand am oder vor dem Stichtag (30 Tage, nicht 31)', () => {
  // Stichtag 2026-03-01: der Snapshot des Tages selbst ist der Anker.
  const s = card([row('2026-02-28', 1000), row('2026-03-01', 2000), row(TODAY, 3000)], 3000).overviewSparkline();
  assert.equal(s.points[0].iso, '2026-03-01');
  assert.equal(s.deltaAbs, 1000);
  // Luecke am Stichtag: der Stand davor gilt weiter.
  const l = card([row('2026-02-20', 1000), row('2026-03-10', 2000)], 3000).overviewSparkline();
  assert.equal(l.points[0].iso, '2026-02-20');
});

test('Sparkline: Zuwachs-Text unter 1 %, ohne Aenderung, mit Vorzeichen des Zuwachses', () => {
  const label = (from, to) => card([row('2026-03-01', from)], to).overviewSparklineDeltaLabel();
  assert.equal(label(100000, 100400), 'overview.trendDelta|{"pct":"+0.4"}');
  assert.equal(label(100000, 99600), 'overview.trendDelta|{"pct":"−0.4"}');
  assert.equal(label(100000, 105000), 'overview.trendDelta|{"pct":"+5"}');
  assert.equal(label(100000, 100000), 'overview.trendUnchanged');
  assert.equal(label(1000000, 1000100), 'Δ +100 bookstats.unit.z', 'rundet auf 0,0 % → Zeichen');
  assert.equal(label(0, 500), 'Δ +500 bookstats.unit.z', 'keine Basis → Zeichen');
});

test('7-Tage-Kachel: ohne Aenderung «unverändert» statt «+0 Z»', () => {
  const c = card([row('2026-03-20', 1000), row('2026-03-30', 1000)], 1000);
  assert.equal(c._fmtDeltaChars(c.overview7DayCharDelta()), 'overview.trendUnchanged');
});

test('Buch ohne Abschnitte: der Live-Stand ist 0, nicht unbekannt — aber kein «neues Buch»', () => {
  const c = card([row('2026-03-20', 5000), row('2026-03-30', 5000)], null);
  assert.equal(c._liveTotals()?.chars, 0);
  assert.equal(c.overviewLatest().chars, 0);
  assert.equal(c.overview7DayCharDelta(), -5000);
  assert.equal(c.overviewLast7Days().at(-1).delta, -5000, 'Balken und Summe sagen dasselbe');
  c.overviewGoalTargetChars = 10000;
  assert.equal(c.overviewGoalProjection().currentChars, 0);
  assert.equal(card([], null).overviewIsNewBook(), false);
});

test('Baum laedt oder ist nicht geladen: Stand unbekannt', () => {
  const c = card([row('2026-03-30', 5000)], null);
  app.treeLoading = true;
  assert.equal(c._liveTotals(), null);
  app.treeLoading = false; app._treeBookId = 99;
  assert.equal(c._liveTotals(), null);
  app._treeBookId = 1;
  assert.equal(c._liveTotals().chars, 0);
});

test('Heute-Ring: 100 % nur bei erreichtem Ziel', () => {
  const ring = (n) => computeTodayRing({ stats: [row('2026-03-30', 0)], tokEsts: { 1: { chars: n } }, todayIso: TODAY, goalChars: 1500 });
  assert.deepEqual([ring(1499).pct, ring(1499).reached], [99, false]);
  assert.equal(ring(1500).pct, 100);
});

test('Heute-Kachel nennt den Vergleichsstand, wenn er aelter als gestern ist', () => {
  assert.match(card([row('2026-03-27', 1000)], 1500).overviewTodaySinceLabel(), /^todayRing\.since\|.*27/);
  assert.equal(card([row('2026-03-30', 1000)], 1500).overviewTodaySinceLabel(), '');
});

test('Kapitel-Verteilung: ein einziges Kapitel hat keinen Median', () => {
  const c = card([], 1000);
  nav.tree = [{ type: 'chapter', id: 10, name: 'Eins', parent_id: null, pages: [{ id: 1 }] }];
  const [r] = c.overviewChapterDistribution();
  assert.deepEqual([r.showMedian, r.showDelta, r.median], [false, false, 0]);
  nav.tree = [];
});

const dash = () => ({ ...memoMethods, ...kapitelDashboardMethods, _memos: {},
  kapitelReviewIncludeSubchapters: () => false });

test('Kapitel-Dashboard: Abschnitte und Position folgen dem in place geaenderten Baum', () => {
  const c = dash();
  nav.tree = [{ type: 'chapter', id: 10, pages: [{ id: 1 }] }];
  assert.equal(c.kdScopePages().length, 1);
  assert.deepEqual(c.kdPosition(), { index: 1, total: 1 });
  nav.tree[0].pages.push({ id: 2 });
  nav.tree.unshift({ type: 'chapter', id: 9, pages: [] });
  app._treeRev++;
  assert.equal(c.kdScopePages().length, 2);
  assert.deepEqual(c.kdPosition(), { index: 2, total: 2 });
});

test('Kapitel-Dashboard: ein Fehlschlag beim Neuladen behaelt den Stand desselben Buchs', async () => {
  const c = dash();
  const heat = { own: [] };
  let ok = true;
  globalThis.fetch = async (url) => (ok
    ? { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => (url.includes('heatmap') ? heat : {}) }
    : { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => '' });
  const warn = console.warn; console.warn = () => {};
  try {
    await c.loadKapitelDashboard(1);
    assert.equal(c.kdHeat, heat);
    ok = false;
    await c.loadKapitelDashboard(1, { fresh: true });
    assert.equal(c.kdHeat, heat, 'Neuladen gescheitert: alter Stand');
    await c.loadKapitelDashboard(2);
    assert.equal(c.kdHeat, null, 'anderes Buch: nie fremde Zahlen');
  } finally { console.warn = warn; }
});

test('Zielprognose: steht der Baum erst nach dem ersten Rendern, zählt der neue Stand', () => {
  const c = card([row('2026-03-20', 5000), row('2026-03-30', 5000)], null);
  c.overviewGoalTargetChars = 10000;
  app.treeLoading = true;
  assert.equal(c.overviewGoalProjection().currentChars, 5000, 'Vorbedingung: Snapshot');
  app.treeLoading = false;
  assert.equal(c.overviewGoalProjection().currentChars, 0);
});

test('Schreibzeit: Heute, 7 Tage und Schnitt aus der Tagesreihe, Wochentage mit Montag zuerst', () => {
  const c = card([], null);
  assert.equal(c.overviewHasWritingTime(), false, 'ohne Daten keine Kachel');
  // TODAY (2026-03-31) ist ein Dienstag; 25.3. liegt noch im 7-Tage-Fenster, 24.3. nicht.
  c.overviewWritingTime = { total_seconds: 13800, daily: [
    { date: '2026-03-24', seconds: 7200 }, { date: '2026-03-25', seconds: 3000 }, { date: TODAY, seconds: 3600 },
  ] };
  assert.equal(c.overviewHasWritingTime(), true);
  const s = c.overviewWritingSummary();
  assert.deepEqual([s.todayMin, s.last7Min, s.totalMin, s.activeDays], [60, 110, 230, 3]);
  assert.deepEqual([s.dailyAvgMin, s.bestDayMin, s.bestDayDate], [77, 120, '2026-03-24']);
  const w = c.overviewWritingWeekdays();
  assert.equal(w[0].label, 'Mo');
  assert.equal(w[1].minutes, 90, 'zwei Dienstage: (120 + 60) / 2');
  assert.equal(w[2].minutes, 50);
  assert.equal(c._fmtMinutes(130), 'mystats.hm|{"h":"2","m":10}');
});
