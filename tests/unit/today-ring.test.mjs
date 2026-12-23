import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWeekBars, computeWritingStreak, computeCharsTodayDelta, computeTodayRing, makeDayDelta } from '../../public/js/today-ring.js';
import { completeLiveBookStats } from '../../public/js/utils.js';

// Kumulative Tages-Snapshots (recorded_at + chars = Buchstand am Tagesende).
// Heute (2026-07-04) hat keinen Snapshot — der Live-Wert kommt aus tokEsts.
const STATS = [
  { recorded_at: '2026-06-30', chars: 100 },
  { recorded_at: '2026-07-01', chars: 600 },   // Delta 500
  { recorded_at: '2026-07-02', chars: 1200 },  // Delta 600
  { recorded_at: '2026-07-03', chars: 1800 },  // Delta 600
];
const TODAY = '2026-07-04';

test('computeWeekBars: 7 Balken, aeltester zuerst, heute markiert', () => {
  const bars = computeWeekBars({ stats: STATS, tokEsts: { 1: { chars: 2400 } }, goalChars: 1500, todayIso: TODAY });
  assert.equal(bars.length, 7);
  assert.equal(bars[6].isToday, true);
  assert.equal(bars.slice(0, 6).every(b => !b.isToday), true);
  // 06-28, 06-29 → 0 | 06-30 ohne Vortagssnapshot → 0 | 07-01=500 | 07-02=600
  // | 07-03=600 | 07-04 heute live (2400-1800)=600.
  assert.deepEqual(bars.map(b => b.chars), [0, 0, 0, 500, 600, 600, 600]);
});

test('computeWeekBars: pct + reached gegen Ziel', () => {
  const bars = computeWeekBars({ stats: STATS, tokEsts: { 1: { chars: 3300 } }, goalChars: 1500, todayIso: TODAY });
  const today = bars[6];
  assert.equal(today.chars, 1500);       // 3300 - 1800
  assert.equal(today.pct, 100);
  assert.equal(today.reached, true);
  assert.equal(today.goalPct, 100);
});

test('computeWeekBars: Tage ueber dem Ziel skalieren am besten Tag, nicht gekappt', () => {
  // Ziel 500, Tage 500/600/600 + heute 1500 → Skala 1500.
  const bars = computeWeekBars({ stats: STATS, tokEsts: { 1: { chars: 3300 } }, goalChars: 500, todayIso: TODAY });
  assert.deepEqual(bars.map(b => b.pct), [0, 0, 0, 33, 40, 40, 100]);
  assert.equal(bars[0].goalPct, 33);
  assert.equal(bars.slice(3).every(b => b.reached), true);
});

test('computeWritingStreak: aufeinanderfolgende Schreibtage', () => {
  // heute 600 (2400-1800) → 07-04,03,02,01 alle >0, 06-30-Delta=0 bricht ab.
  const s = computeWritingStreak({ stats: STATS, tokEsts: { 1: { chars: 2400 } }, todayIso: TODAY });
  assert.equal(s, 4);
});

test('computeWritingStreak: heute==0 bricht die Serie nicht (Kulanz)', () => {
  // Live == letzter Snapshot → heute-Delta 0; Serie zaehlt ab gestern.
  const s = computeWritingStreak({ stats: STATS, tokEsts: { 1: { chars: 1800 } }, todayIso: TODAY });
  assert.equal(s, 3);   // 07-03, 07-02, 07-01
});

test('computeWritingStreak: keine Daten → 0', () => {
  assert.equal(computeWritingStreak({ stats: [], tokEsts: {}, todayIso: TODAY }), 0);
});

test('computeCharsTodayDelta: Import am selben Tag zaehlt nicht als geschrieben', () => {
  // Vortag echter Nacht-Snapshot (1800). Heute 300 geschrieben, dann 5000
  // importiert: der Import-Sync schreibt die heutige Zeile mit Zaehler 5000.
  const stats = [...STATS, { recorded_at: TODAY, chars: 7100, imported_chars: 5000 }];
  assert.equal(computeCharsTodayDelta(stats, { 1: { chars: 7100 } }, { todayIso: TODAY }), 300);
  // Ohne Live-Stand: heutiger Snapshot ohne Zaehler gegen den Vortag.
  assert.equal(computeCharsTodayDelta(stats, {}, { todayIso: TODAY }), 300);
});

test('computeCharsTodayDelta: Vortag mit aelterem Import-Zaehler', () => {
  const stats = [
    { recorded_at: '2026-07-03', chars: 6800, imported_chars: 5000 },
    { recorded_at: TODAY, chars: 6800, imported_chars: 5000 },
  ];
  assert.equal(computeCharsTodayDelta(stats, { 1: { chars: 7000 } }, { todayIso: TODAY }), 200);
});

// Vollstaendigkeits-Regel des Live-Stands (utils/format.js#completeLiveBookStats):
// auf ihr stehen Hero, Heute-Ring, 7-Tage-Bilanz und Schreibziel-Prognose.

test('completeLiveBookStats: nur bei vollständiger Abdeckung aller Seiten', () => {
  const ts = { 1: { chars: 100, words: 20, tok: 25 }, 2: { chars: 50, words: 10, tok: 12 } };
  assert.deepEqual(completeLiveBookStats(ts, [{ id: 1 }, { id: 2 }]), { chars: 150, words: 30, tok: 37 });
  assert.equal(completeLiveBookStats(ts, [{ id: 1 }, { id: 2 }, { id: 3 }]), null, 'Seite 3 fehlt');
  assert.equal(completeLiveBookStats({}, []), null, 'Buch ohne Seiten');
});

test('completeLiveBookStats: Einträge gelöschter Seiten zählen nicht', () => {
  const ts = { 1: { chars: 100 }, 99: { chars: 5000 } };
  assert.equal(completeLiveBookStats(ts, [{ id: 1 }]).chars, 100);
});

test('completeLiveBookStats: ohne Seitenliste gilt eine positive Summe', () => {
  assert.equal(completeLiveBookStats({ 1: { chars: 10 } }).chars, 10);
  assert.equal(completeLiveBookStats({ 1: { chars: 0 } }), null);
});

test('Heute-Ring (Header-Pfad): Teil-tokEsts fallen auf den Snapshot statt Minus-Tag', () => {
  const stats = [
    { recorded_at: '2026-07-03', chars: 10000 },
    { recorded_at: '2026-07-04', chars: 10400 },
  ];
  const pages = [{ id: 1 }, { id: 2 }];
  const partial = { 1: { chars: 3000 } };
  const ring = computeTodayRing({ stats, tokEsts: partial, pages, todayIso: '2026-07-04', goalChars: 1500 });
  assert.equal(ring.chars, 400, 'heutiger Snapshot minus Vortag');
  const dd = makeDayDelta({ stats, tokEsts: partial, pages, todayIso: '2026-07-04' });
  assert.equal(dd('2026-07-04'), 400);
  const full = { 1: { chars: 3000 }, 2: { chars: 7600 } };
  assert.equal(makeDayDelta({ stats, tokEsts: full, pages, todayIso: '2026-07-04' })('2026-07-04'), 600);
});

test('Heute-Ring: neues Buch nur auf ausdrückliche Anforderung gegen 0', () => {
  const pages = [{ id: 1 }];
  const ts = { 1: { chars: 900 } };
  assert.equal(computeTodayRing({ stats: [], tokEsts: ts, pages, todayIso: '2026-07-04' }).chars, 0);
  assert.equal(computeTodayRing({ stats: [], tokEsts: ts, pages, todayIso: '2026-07-04', newBookBaseline: true }).chars, 900);
  assert.equal(computeTodayRing({ stats: [], tokEsts: {}, pages, todayIso: '2026-07-04', newBookBaseline: true }).chars, 0,
    'unvollständiger Live-Stand → nichts');
});

test('computeTodayRing: Naeherung, wenn der Vergleichsstand aelter als gestern ist', () => {
  const gap = [{ recorded_at: '2026-06-30', chars: 100 }, { recorded_at: '2026-07-01', chars: 600 }];
  const ring = computeTodayRing({ stats: gap, tokEsts: { 1: { chars: 900 } }, todayIso: TODAY });
  assert.deepEqual([ring.chars, ring.approx, ring.since], [300, true, '2026-07-01'], 'Nacht-Abgleiche 02./03. fehlen');
  const ok = computeTodayRing({ stats: STATS, tokEsts: { 1: { chars: 2400 } }, todayIso: TODAY });
  assert.deepEqual([ok.approx, ok.since], [false, '2026-07-03']);
  const none = computeTodayRing({ stats: [], tokEsts: { 1: { chars: 900 } }, todayIso: TODAY });
  assert.deepEqual([none.approx, none.since], [false, null], 'ohne Stand leer, keine Naeherung');
});

test('newBookBaseline gilt fuer Ring, 7-Tage-Balken und Serie gleich', () => {
  const pages = [{ id: 1 }];
  const ts = { 1: { chars: 900 } };
  const opts = { stats: [], tokEsts: ts, pages, todayIso: TODAY, newBookBaseline: true };
  assert.equal(computeTodayRing(opts).chars, 900);
  assert.equal(computeTodayRing(opts).approx, false);
  const bars = computeWeekBars({ ...opts, goalChars: 1500 });
  assert.equal(bars[6].chars, 900, 'Heute-Balken = Ring');
  assert.equal(computeWritingStreak(opts), 1);
  assert.equal(makeDayDelta(opts)(TODAY), 900);
  assert.equal(makeDayDelta(opts)('2026-07-03'), null, 'vor der Anlage: keine Datenlage');
  // Ohne Flag bleibt es leer (Verlauf evtl. nur nicht geladen).
  assert.equal(computeWeekBars({ ...opts, newBookBaseline: false, goalChars: 1500 })[6].chars, 0);
});
