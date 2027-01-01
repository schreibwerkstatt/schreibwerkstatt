// «Meine Statistik»: Zustände, in denen die Karte falsche Zahlen zeigte —
// Schreibtempo, Reihen mit fehlenden Werten, fertige Bücher, Ladefehler des
// Verlaufs, Mitautorin ohne eigenes Buch. Regeln: docs/my-stats.md.
import test from 'node:test';
import assert from 'node:assert/strict';

let factory = null;
globalThis.window = { __app: { uiLocale: 'de', t: (k) => k, tn: (k) => k }, Alpine: { data: (_n, f) => { factory = f; } } };
globalThis.Alpine = { store: () => ({ books: [], uiLocale: 'de' }) };
globalThis.requestAnimationFrame = () => {};

const C = await import('../../public/js/cards/my-stats-compute.js');
const { computeVocabTrend } = await import('../../public/js/cards/my-stats-trends.js');
const { registerMyStatsCard } = await import('../../public/js/cards/my-stats-card.js');
const { localIsoDaysAgo } = await import('../../public/js/utils.js');
registerMyStatsCard();
const card = () => Object.assign(Object.create(null, Object.getOwnPropertyDescriptors(factory())), { $nextTick: () => {} });

const snap = (book_id, recorded_at, chars, extra = {}) => ({ book_id, recorded_at, chars, ...extra });

test('Schreibtempo: Altbestand ohne erfasste Schreibzeit zählt nicht als geschrieben', () => {
  const history = [snap(1, '2026-06-01', 2_000_000), snap(1, '2026-06-02', 2_005_000)];
  const writing = [{ book_id: 1, date: '2026-06-02', seconds: 3600 }];
  assert.equal(C.computeWritingPace(history, writing), 5000);
});

test('Schreibtempo: Zeit der Mitautoren steht im Nenner, Zeitraum begrenzt die Tage', () => {
  const history = [snap(1, '2026-06-01', 0), snap(1, '2026-06-02', 6000), snap(1, '2026-06-03', 26000)];
  const own = [{ book_id: 1, date: '2026-06-02', seconds: 3600 }, { book_id: 1, date: '2026-06-03', seconds: 3600 }];
  const others = [{ book_id: 1, date: '2026-06-02', seconds: 3600 }];
  assert.equal(C.computeWritingPace(history, own, { others, to: '2026-06-02' }), 3000);
  assert.equal(C.computeWritingPace(history, own, { others, from: '2026-06-03' }), 20000);
});

test('Schreibtempo: ein Tag, an dem nur Mitautoren schrieben, ist nicht mein Tempo', () => {
  const history = [snap(1, '2026-06-01', 0), snap(1, '2026-06-02', 6000)];
  const others = [{ book_id: 1, date: '2026-06-02', seconds: 3600 }];
  assert.equal(C.computeWritingPace(history, [], { others }), 0);
});

test('Reihe mit fehlenden Werten: nicht erfasst ist keine 0', () => {
  const rows = [snap(1, '2026-10-31', 9, { unique_words: null }), snap(1, '2026-11-01', 9, { unique_words: 700 })];
  assert.deepEqual(C.rowsWithMetric(rows, 'unique_words').map(r => r.recorded_at), ['2026-11-01']);
  assert.equal(C.rowsWithMetric(rows, 'normseiten').length, 2);
});

test('Wortformen-Trend: ein Buch ohne Vergleichswert täuscht kein Wachstum vor', () => {
  const old = localIsoDaysAgo(40), now = localIsoDaysAgo(1);
  const r = computeVocabTrend([
    { book_id: 1, recorded_at: old, unique_words: 5000 }, { book_id: 1, recorded_at: now, unique_words: 5000 },
    { book_id: 2, recorded_at: old, unique_words: null }, { book_id: 2, recorded_at: now, unique_words: 4000 },
  ]);
  assert.equal(r.trend, 0);
  assert.equal(r.total, 9000);
});

test('Fertiges Buch unter dem Zielumfang ist nicht überfällig', () => {
  const [row] = C.computeBookGoals([{ book_id: 1, chars: 900, goal_target_chars: 1000, goal_deadline: '2020-01-01', is_finished: true }]);
  assert.equal(row.status, 'finished');
  const [late] = C.computeBookGoals([{ book_id: 1, chars: 900, goal_target_chars: 1000, goal_deadline: '2020-01-01' }]);
  assert.equal(late.status, 'overdue');
});

test('Verlauf nicht ladbar: Karte meldet den Fehler statt Nullen zu zeigen', async () => {
  const c = card();
  globalThis.fetch = async (url) => (url.includes('history')
    ? { ok: false, status: 500 }
    : { ok: true, json: async () => ({ chars: 100, writing_seconds: 60, books_detail: [] }) });
  const err = console.error; console.error = () => {};
  try { await c.loadMyStats(); } finally { console.error = err; }
  assert.equal(c.myStatsError, 'mystats.loadError');
  assert.equal(c.myStatsData, null);
});

test('Mitautorin ohne eigenes Buch sieht ihre Sprints', () => {
  const c = card();
  c.myStatsData = { books: 0, chars: 0, writing_seconds: 0, books_detail: [] };
  assert.equal(c.myStatsIsEmpty, true);
  c.myStatsSprints = [{ started_at: '2026-06-01T10:00:00Z', seconds: 1500, planned_seconds: 1500, chars_start: 0, chars_end: 900 }];
  assert.equal(c.myStatsShowGrid, true);
  assert.equal(c.myStatsIsEmpty, false);
});

test('Fehlertypen: Rangliste im Zeitraum, Übernahmequote nur aus entschiedenen, Trend je 1000 Wörter', () => {
  const findings = [
    { date: '2026-05-10', typ: 'grammatik', found: 20, decided: 20, accepted: 20, first: 20 },
    { date: '2026-06-10', typ: 'grammatik', found: 10, decided: 8, accepted: 6, first: 10 },
    { date: '2026-06-11', typ: 'stil', found: 12, decided: 0, accepted: 0, first: 4 },
  ];
  const words = [{ date: '2026-05-10', words: 2000 }, { date: '2026-06-10', words: 2000 }];
  const r = C.computeErrorTypes(findings, words, { active: true, from: '2026-06-01', to: '2026-06-30' }, '2026-06-30');
  assert.deepEqual(r.rows.map(x => [x.typ, x.found, x.acceptedPct]), [['stil', 12, null], ['grammatik', 10, 75]]);
  assert.deepEqual([r.rows[1].trend, r.rows[1].rate, r.rows[1].prevRate], [-1, 5, 10]);
  assert.equal(C.computeErrorTypes(findings, [], { active: false }, '2026-06-30').rows[0].trend, null, 'ohne Textmenge kein Trend');
});

test('Neu/gestrichen und Schreibort aus den Tageswerten', () => {
  const rows = [
    { date: '2026-06-01', source: 'main', mobile: 0, added: 800, removed: 200 },
    { date: '2026-06-02', source: 'lektorat-apply', mobile: 0, added: 100, removed: 100 },
    { date: '2026-06-02', source: 'focus', mobile: 1, added: 600, removed: 200 },
  ];
  const a = C.computeActivity(rows, { active: false });
  assert.deepEqual([a.added, a.removed, a.net, a.removedPct], [1500, 500, 1000, 25]);
  assert.deepEqual(a.places.map(p => [p.key, p.share]), [['notebook', 60], ['focus', 40]]);
  assert.equal(a.mobilePct, 40);
  assert.equal(C.computeActivity([{ date: '2026-06-01', source: 'androidapp', mobile: 1, added: 5, removed: 0 }], { active: false }).places[0].key, 'androidapp');
  assert.equal(C.computeActivity(rows, { active: true, from: '2026-07-01', to: null }).hasData, false);
});

const quiet = async (fn) => { const e = console.error; console.error = () => {}; try { await fn(); } finally { console.error = e; } };

test('KI-Jobs nicht ladbar: Fehler statt «noch keine Läufe»', async () => {
  const c = card();
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), headers: new Map() });
  await quiet(() => c.loadMyJobStats());
  assert.equal(c.myJobStats, null);
  assert.equal(c.myJobStatsFailed, true);
});

test('Läufe eines Typs nicht ladbar: Fehler wird nicht gemerkt, erneutes Laden fragt wieder', async () => {
  const c = card();
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), headers: new Map() });
  await quiet(() => c.toggleMyJobRuns('check'));
  assert.equal(c.myJobRunsFailed, 'check');
  assert.equal(c.myJobRuns.check, undefined);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => [{ jobId: 'a' }], headers: new Map() });
  await c.loadMyJobRuns('check');
  assert.equal(c.myJobRunsFailed, null);
  assert.equal(c.myJobRuns.check.length, 1);
});

test('Karte über Mitternacht offen: gleiche Daten, neuer Tag — gemerkte Werte werden verworfen', async (t) => {
  const c = card();
  globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-06-10T12:00:00Z') });
  await c.loadMyStats();
  const cellsToday = () => c.myStatsStreak().weeks.flat().filter(x => x.iso).at(-1).iso;
  assert.equal(cellsToday(), '2026-06-10');
  t.mock.timers.setTime(Date.parse('2026-06-11T12:00:00Z'));
  await c.loadMyStats({ silent: true });
  assert.equal(cellsToday(), '2026-06-11');
});
