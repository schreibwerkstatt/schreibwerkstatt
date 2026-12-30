// Tests fuer die pure Compute-Funktionen von „Meine Statistik".
// Quelle ist die writing-Zeitreihe (Rows { book_id, date, seconds }).
import test from 'node:test';
import assert from 'node:assert/strict';

// utils/date.js liest window.__app fuer Timezone — minimal stubben.
globalThis.window = { __app: { uiLocale: 'de' } };

const { computeWritingTimeStreak, computeWeekdayPattern, computeDerived, computeMilestones, secondsByDate,
        computeReadability, computeWeeklyDelta, computePerBookTime, computeEffortSplit,
        computeVolumeDelta, computeHourPattern, computeGoalAttainment, computeBookGoals,
        filterByWindow } =
  await import('../../public/js/cards/my-stats-compute.js');
const { computeVolumeByCategory } = await import('../../public/js/cards/my-stats-category.js');

import { localIsoDaysAgo } from '../../public/js/utils.js';
const isoDaysAgo = (n) => localIsoDaysAgo(n);

test('secondsByDate summiert mehrere Buecher pro Tag', () => {
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 600 },
    { book_id: 2, date: '2026-06-01', seconds: 300 },
    { book_id: 1, date: '2026-06-02', seconds: 120 },
  ];
  const m = secondsByDate(rows);
  assert.equal(m.get('2026-06-01'), 900);
  assert.equal(m.get('2026-06-02'), 120);
});

test('computeWritingTimeStreak: aktuelle Serie endet heute', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(0), seconds: 600 },
    { book_id: 1, date: isoDaysAgo(1), seconds: 600 },
    { book_id: 1, date: isoDaysAgo(2), seconds: 600 },
  ];
  const r = computeWritingTimeStreak(rows);
  assert.equal(r.currentStreak, 3);
  assert.equal(r.longestStreak, 3);
  assert.equal(r.totalActiveDays, 3);
  assert.equal(r.weeksCount, 52);
  assert.equal(r.weeks.length, 52);
});

test('computeWritingTimeStreak: heute offen bricht die Serie nicht', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(1), seconds: 600 },
    { book_id: 1, date: isoDaysAgo(2), seconds: 600 },
  ];
  const r = computeWritingTimeStreak(rows);
  assert.equal(r.currentStreak, 2, 'gestern + vorgestern zaehlen, heute leer unschaedlich');
});

test('computeWritingTimeStreak: Luecke bricht die aktuelle Serie', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(0), seconds: 600 },
    // Luecke bei isoDaysAgo(1)
    { book_id: 1, date: isoDaysAgo(2), seconds: 600 },
    { book_id: 1, date: isoDaysAgo(3), seconds: 600 },
  ];
  const r = computeWritingTimeStreak(rows);
  assert.equal(r.currentStreak, 1);
  assert.equal(r.longestStreak, 2);
  assert.equal(r.totalActiveDays, 3);
});

test('computeWritingTimeStreak: leere Eingabe → alles 0', () => {
  const r = computeWritingTimeStreak([]);
  assert.equal(r.currentStreak, 0);
  assert.equal(r.longestStreak, 0);
  assert.equal(r.totalActiveDays, 0);
});

test('computeWeekdayPattern: Ø Minuten je Kalendertag des Wochentags, pct relativ zum Max', () => {
  // 2026-06-01 ist ein Montag. Fenster Mo 01.06. – Mo 08.06.: zwei Montage, je ein Di..So.
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 3600 }, // Mo
    { book_id: 2, date: '2026-06-01', seconds: 1200 }, // Mo, zweites Buch
    { book_id: 1, date: '2026-06-03', seconds: 1800 }, // Mi
  ];
  const wd = computeWeekdayPattern(rows, '2026-06-01', '2026-06-08', new Date('2026-06-20T12:00:00'));
  assert.equal(wd.length, 7);
  assert.equal(wd[0].minutes, 40, 'Mo = 80 min an zwei Montagen = Ø 40');
  assert.equal(wd[0].totalMinutes, 80);
  assert.equal(wd[0].occurrences, 2);
  assert.equal(wd[0].days, 1, 'ein aktiver Montag');
  assert.equal(wd[2].minutes, 30, 'Mi = 30 min an einem Mittwoch');
  assert.equal(wd[2].pct, 75, 'relativ zum Maximum (Mo, 40)');
  assert.equal(wd[0].pct, 100);
  assert.equal(wd[1].minutes, 0, 'Di leer');
});

test('computeWeekdayPattern: Zeitraum vor dem ersten Schreibtag zählt nicht in den Nenner', () => {
  // Fenster Mo 01.06. – So 14.06., geschrieben wird erst ab Mo 08.06.
  const rows = [{ book_id: 1, date: '2026-06-08', seconds: 3600 }];
  const today = new Date('2026-06-20T12:00:00');
  const wd = computeWeekdayPattern(rows, '2026-06-01', '2026-06-14', today);
  assert.equal(wd[0].occurrences, 1, 'nur der Montag ab dem ersten Schreibtag');
  assert.equal(wd[0].minutes, 60);
  // Erster Schreibtag der ganzen Reihe liegt vor dem Fenster: dann zählt das ganze Fenster.
  const wd2 = computeWeekdayPattern(rows, '2026-06-01', '2026-06-14', today, { firstActiveIso: '2026-05-01' });
  assert.equal(wd2[0].occurrences, 2);
  assert.equal(wd2[0].minutes, 30);
});

test('computeWeekdayPattern: ohne Zeitraum ab dem ersten Schreibtag, heute zaehlt mit', () => {
  // Heute = Mi 2026-06-10. Erster Schreibtag Mo 01.06. → zwei Montage, zwei Mittwoche (inkl. heute).
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 3600 },
    { book_id: 1, date: '2026-06-10', seconds: 1200 }, // heute
  ];
  const wd = computeWeekdayPattern(rows, null, null, new Date('2026-06-10T12:00:00'));
  assert.equal(wd[0].occurrences, 2);
  assert.equal(wd[0].minutes, 30);
  assert.equal(wd[2].occurrences, 2);
  assert.equal(wd[2].minutes, 10);
  // Bis-Datum in der Zukunft endet heute.
  assert.equal(computeWeekdayPattern(rows, '2026-06-01', '2026-06-30', new Date('2026-06-10T12:00:00'))[4].occurrences, 1);
});

test('computeDerived: Tagesschnitt, bester Tag', () => {
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 5400 }, // 90 min — bester Tag
    { book_id: 1, date: '2026-06-02', seconds: 1800 }, // 30 min
  ];
  const d = computeDerived(rows);
  assert.equal(d.activeDays, 2);
  assert.equal(d.dailyAvgMin, 60, '(90+30)/2');
  assert.equal(d.bestDayMin, 90);
  assert.equal(d.bestDayDate, '2026-06-01');
});

test('computeMilestones: hoechste erreichte Stufe je Kategorie + naechstes Ziel', () => {
  const data = { chars: 120000, words: 12000, books: 2 };
  const derived = { activeDays: 35 };
  const m = computeMilestones(data, derived);
  const byCat = Object.fromEntries(m.achieved.map(a => [a.category, a.target]));
  assert.equal(byCat.chars, 100000);
  assert.equal(byCat.words, 10000);
  assert.equal(byCat.activeDays, 30);
  assert.equal(byCat.books, 1);
  assert.ok(m.next, 'es gibt ein naechstes Ziel');
  assert.ok(m.next.progress >= 0 && m.next.progress <= 100);
});

test('computeMilestones: nichts erreicht → leere Badges, aber naechstes Ziel', () => {
  const m = computeMilestones({ chars: 0, words: 0, books: 0 }, { activeDays: 0 });
  assert.equal(m.achieved.length, 0);
  assert.ok(m.next);
});

test('computeReadability: chars-gewichteter Mittelwert ueber letztes Snapshot je Buch', () => {
  const rows = [
    // Buch 1: zwei Snapshots, letzter zaehlt; Buch 2: ein Snapshot.
    { book_id: 1, recorded_at: '2026-06-01', chars: 1000, avg_flesch_de: 50, avg_lix: 40, avg_sentence_len: 12 },
    { book_id: 1, recorded_at: '2026-06-10', chars: 3000, avg_flesch_de: 60, avg_lix: 45, avg_sentence_len: 14 },
    { book_id: 2, recorded_at: '2026-06-09', chars: 1000, avg_flesch_de: 80, avg_lix: 35, avg_sentence_len: 10 },
  ];
  const r = computeReadability(rows);
  assert.ok(r.hasData);
  assert.equal(r.multiLanguage, false);
  const [g] = r.groups;
  // (60*3000 + 80*1000) / 4000 = 65
  assert.equal(g.flesch, 65);
  assert.equal(g.lix, (45 * 3000 + 35 * 1000) / 4000);
});

test('computeReadability: je Messsprache gemittelt, nie über die Sprachgrenze', () => {
  const rows = [
    { book_id: 1, recorded_at: '2026-06-10', chars: 3000, avg_flesch_de: 55, avg_lix: 45, avg_sentence_len: 14 },
    { book_id: 2, recorded_at: '2026-06-10', chars: 1000, avg_flesch_de: 85, avg_lix: 25, avg_sentence_len: 9 },
    { book_id: 3, recorded_at: '2026-06-10', chars: 1000, avg_flesch_de: 65, avg_lix: 35, avg_sentence_len: 12 },
  ];
  // Buch 3 ohne Angabe gilt als Deutsch (lib/style-lang.js#styleLanguage).
  const r = computeReadability(rows, new Date(), { 1: 'de', 2: 'en' });
  assert.equal(r.multiLanguage, true);
  assert.deepEqual(r.groups.map(g => g.language), ['de', 'en'], 'Hauptsprache zuerst');
  assert.equal(r.groups[0].flesch, (55 * 3000 + 65 * 1000) / 4000);
  assert.equal(r.groups[1].flesch, 85);
  assert.equal(r.groups[1].sentenceLen, 9);
});

test('computeReadability: ohne Werte → hasData false, Trends 0', () => {
  const r = computeReadability([{ book_id: 1, recorded_at: '2026-06-01', chars: 1000, avg_flesch_de: null, avg_lix: null, avg_sentence_len: null }]);
  assert.equal(r.hasData, false);
  assert.deepEqual(r.groups, []);
});

test('computeReadability: Trend vergleicht mit ~30 Tagen zuvor', () => {
  const rows = [
    { book_id: 1, recorded_at: isoDaysAgo(40), chars: 1000, avg_flesch_de: 50, avg_lix: 50, avg_sentence_len: 12 },
    { book_id: 1, recorded_at: isoDaysAgo(0),  chars: 1000, avg_flesch_de: 60, avg_lix: 45, avg_sentence_len: 12 },
  ];
  const [g] = computeReadability(rows).groups;
  assert.equal(g.fleschTrend, 1, 'Flesch gestiegen');
  assert.equal(g.lixTrend, -1, 'LIX gesunken');
  assert.equal(g.sentenceLenTrend, 0, 'Satzlaenge unveraendert');
});

test('computeWeeklyDelta: Zuwachs diese Woche vs. letzte Woche', () => {
  // chars = kumulierte Gesamtgroesse. Basis je Woche = letzter Snapshot davor.
  const rows = [
    { book_id: 1, recorded_at: isoDaysAgo(20), chars: 1000 }, // vor letzter Woche
    { book_id: 1, recorded_at: isoDaysAgo(9),  chars: 1500 }, // Basis letzte Woche-Ende grob
    { book_id: 1, recorded_at: isoDaysAgo(0),  chars: 2200 }, // jetzt
  ];
  const r = computeWeeklyDelta(rows);
  assert.equal(typeof r.thisWeek, 'number');
  assert.equal(typeof r.lastWeek, 'number');
  assert.ok(r.thisWeek >= 0);
});

test('computePerBookTime: absteigend sortiert, pct relativ zum Spitzenbuch', () => {
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 600 },
    { book_id: 2, date: '2026-06-01', seconds: 1800 },
    { book_id: 1, date: '2026-06-02', seconds: 600 },
  ];
  const r = computePerBookTime(rows);
  assert.equal(r.length, 2);
  assert.equal(r[0].book_id, 2, 'Buch 2 fuehrt (1800s)');
  assert.equal(r[0].pct, 100);
  assert.equal(r[1].book_id, 1);
  assert.equal(r[1].minutes, 20);
  assert.equal(r[1].pct, Math.round((1200 / 1800) * 100));
});

test('computePerBookTime: Buecher ohne Zeit fallen raus', () => {
  const r = computePerBookTime([{ book_id: 1, date: '2026-06-01', seconds: 0 }]);
  assert.equal(r.length, 0);
});

test('computeEffortSplit: Prozente summieren grob zu 100', () => {
  const e = computeEffortSplit(7200, 1800); // 2h schreiben, 30min lektorat
  assert.ok(e.hasData);
  assert.equal(e.writingPct, 80);
  assert.equal(e.lektoratPct, 20);
});

test('computeEffortSplit: ohne Daten → hasData false', () => {
  const e = computeEffortSplit(0, 0);
  assert.equal(e.hasData, false);
  assert.equal(e.writingPct, 0);
});

test('filterByWindow: from/to inklusive, null = unbegrenzt', () => {
  const rows = [
    { date: '2026-06-01', seconds: 1 },
    { date: '2026-06-05', seconds: 2 },
    { date: '2026-06-10', seconds: 3 },
    { date: null,         seconds: 9 },
  ];
  assert.deepEqual(filterByWindow(rows, 'date', '2026-06-05', '2026-06-10').map(r => r.seconds), [2, 3]);
  assert.deepEqual(filterByWindow(rows, 'date', null, '2026-06-05').map(r => r.seconds), [1, 2]);
  assert.deepEqual(filterByWindow(rows, 'date', '2026-06-05', null).map(r => r.seconds), [2, 3]);
  assert.equal(filterByWindow(rows, 'date', null, null).length, 3, 'Rows ohne Datum fallen raus');
});

test('computeVolumeDelta: Zuwachs = Endstand minus Basis vor Fensterbeginn', () => {
  const rows = [
    { book_id: 1, recorded_at: '2026-05-31', chars: 1000, words: 200, page_count: 2 }, // Basis (Tag vor from)
    { book_id: 1, recorded_at: '2026-06-15', chars: 1800, words: 360, page_count: 3 }, // im Fenster
    { book_id: 1, recorded_at: '2026-06-30', chars: 2500, words: 500, page_count: 4 }, // Endstand <= to
    { book_id: 1, recorded_at: '2026-07-05', chars: 9999, words: 999, page_count: 9 }, // nach to → ignoriert
  ];
  const v = computeVolumeDelta(rows, '2026-06-01', '2026-06-30');
  assert.equal(v.chars, 1500, '2500 - 1000');
  assert.equal(v.words, 300);
  assert.equal(v.pages, 2);
});

test('computeVolumeDelta: Buch ohne Basis-Snapshot → voller Zuwachs', () => {
  const rows = [
    { book_id: 2, recorded_at: '2026-06-10', chars: 800, words: 100, page_count: 1 }, // erst im Fenster angelegt
  ];
  const v = computeVolumeDelta(rows, '2026-06-01', '2026-06-30');
  assert.equal(v.chars, 800);
});

test('computeVolumeDelta: to=null → juengster Snapshot als Endstand', () => {
  const rows = [
    { book_id: 1, recorded_at: '2026-05-31', chars: 1000, words: 200, page_count: 2 },
    { book_id: 1, recorded_at: '2026-06-20', chars: 1700, words: 340, page_count: 3 },
  ];
  const v = computeVolumeDelta(rows, '2026-06-01', null);
  assert.equal(v.chars, 700);
});

test('computeHourPattern: 24 Buckets, Minuten + pct relativ zum Max, Peak-Stunde', () => {
  const rows = [
    { hour: 9, seconds: 1200 },   // 20 min
    { hour: 9, seconds: 600 },    // +10 min → 30 min gesamt
    { hour: 22, seconds: 900 },   // 15 min
  ];
  const r = computeHourPattern(rows);
  assert.equal(r.hours.length, 24);
  assert.equal(r.hasData, true);
  assert.equal(r.hours[9].minutes, 30);
  assert.equal(r.hours[9].pct, 100);     // Max
  assert.equal(r.hours[22].minutes, 15);
  assert.equal(r.hours[22].pct, 50);     // 15/30
  assert.equal(r.hours[0].minutes, 0);
  assert.equal(r.peakHour, 9);
});

test('computeHourPattern: leere/ungueltige Eingabe → hasData false, peakHour null', () => {
  const r = computeHourPattern([{ hour: 99, seconds: 100 }, { hour: -1, seconds: 50 }]);
  assert.equal(r.hasData, false);
  assert.equal(r.peakHour, null);
  assert.equal(r.hours.length, 24);
});

test('computeGoalAttainment: ohne Ziel → active false', () => {
  assert.equal(computeGoalAttainment([], 0).active, false);
  assert.equal(computeGoalAttainment([], null).active, false);
});

test('computeGoalAttainment: heute live gegen Ziel, Fortschritt + erreicht', () => {
  const rows = [{ book_id: 1, date: isoDaysAgo(0), seconds: 0 }];
  // Ziel 30 min, heute 1200s = 20 min live → 67% (gerundet), noch nicht erreicht
  const r = computeGoalAttainment(rows, 30, 1200);
  assert.equal(r.active, true);
  assert.equal(r.goalMinutes, 30);
  assert.equal(r.todayMinutes, 20);
  assert.equal(r.progressPct, 67);
  assert.equal(r.reachedToday, false);
});

test('computeGoalAttainment: erreichte Tage + Serie (heute offen bricht nicht)', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(1), seconds: 2400 }, // 40 min ≥ 30
    { book_id: 1, date: isoDaysAgo(2), seconds: 1800 }, // 30 min ≥ 30
    { book_id: 1, date: isoDaysAgo(3), seconds: 600 },  // 10 min < 30 (Bruch)
  ];
  // heute noch 0 → offen, darf die Serie aus gestern/vorgestern nicht brechen
  const r = computeGoalAttainment(rows, 30, 0);
  assert.equal(r.daysHit, 2);
  assert.equal(r.currentStreak, 2);
  assert.equal(r.longestStreak, 2);
  assert.equal(r.reachedToday, false);
});

test('computeGoalAttainment: heute erreicht zaehlt in die Serie', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(0), seconds: 1800 }, // 30 min heute
    { book_id: 1, date: isoDaysAgo(1), seconds: 2400 }, // 40 min gestern
  ];
  const r = computeGoalAttainment(rows, 30, 1800);
  assert.equal(r.reachedToday, true);
  assert.equal(r.currentStreak, 2);
  assert.equal(r.progressPct, 100);
});

// ── computeBookGoals (Pro-Buch-Ziel-Übersicht) ──────────────────────────────
test('computeBookGoals: Fortschritt, erreicht, gedeckelter Balken', () => {
  const rows = computeBookGoals([
    { book_id: 1, chars: 60000, words: 9000, pages: 40, goal_target_chars: 50000, goal_deadline: null, daily_goal_chars: null },
  ]);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.hasGoal, true);
  assert.equal(r.reached, true);
  assert.equal(r.pctRaw, 120);   // ungedeckelt für die Zahl
  assert.equal(r.pct, 100);      // gedeckelt für den Balken
  assert.equal(r.remainingChars, 0);
  assert.equal(r.status, 'reached');
});

test('computeBookGoals: Frist in der Zukunft → due mit daysRemaining', () => {
  const today = new Date('2026-06-26T12:00:00');
  const rows = computeBookGoals([
    { book_id: 1, chars: 10000, goal_target_chars: 50000, goal_deadline: '2026-07-06' },
  ], [], today);
  const r = rows[0];
  assert.equal(r.status, 'due');
  assert.equal(r.daysRemaining, 10);
  assert.equal(r.remainingChars, 40000);
  assert.equal(r.pctRaw, 20);
});

test('computeBookGoals: abgelaufene Frist + Ziel verfehlt → overdue', () => {
  const today = new Date('2026-06-26T12:00:00');
  const rows = computeBookGoals([
    { book_id: 1, chars: 10000, goal_target_chars: 50000, goal_deadline: '2026-06-20' },
  ], [], today);
  assert.equal(rows[0].status, 'overdue');
  assert.equal(rows[0].daysRemaining, -6);
});

test('computeBookGoals: Ziel ohne Frist → open; Ziel erreicht schlägt Frist', () => {
  const today = new Date('2026-06-26T12:00:00');
  const rows = computeBookGoals([
    { book_id: 1, chars: 10000, goal_target_chars: 50000, goal_deadline: null },
    { book_id: 2, chars: 60000, goal_target_chars: 50000, goal_deadline: '2026-06-20' },
  ], [], today);
  const byId = Object.fromEntries(rows.map(r => [r.book_id, r]));
  assert.equal(byId[1].status, 'open');
  assert.equal(byId[2].status, 'reached'); // erreicht, obwohl Frist abgelaufen
});

test('computeBookGoals: Tagesziel = Live-Stand minus Vortags-Snapshot, geklemmt', () => {
  const today = new Date('2026-06-26T12:00:00');
  const history = [
    { book_id: 1, recorded_at: '2026-06-24', chars: 11000 }, // älter
    { book_id: 1, recorded_at: '2026-06-25', chars: 12000 }, // letzter Snapshot vor heute
  ];
  // Live 13500 − Vortags-Snapshot 12000 = 1500 heute geschrieben, Tagesziel 2000.
  const rows = computeBookGoals([
    { book_id: 1, chars: 13500, goal_target_chars: 50000, daily_goal_chars: 2000 },
  ], history, today);
  const r = rows[0];
  assert.equal(r.charsToday, 1500);
  assert.equal(r.hasDailyGoal, true);
  assert.equal(r.dailyGoalChars, 2000);
  assert.equal(r.dailyReached, false);
  assert.equal(r.dailyPct, 75);
});

test('computeBookGoals: Tagesziel erreicht', () => {
  const today = new Date('2026-06-26T12:00:00');
  const history = [{ book_id: 1, recorded_at: '2026-06-25', chars: 12000 }];
  const rows = computeBookGoals([
    { book_id: 1, chars: 15000, daily_goal_chars: 2000 },
  ], history, today);
  assert.equal(rows[0].charsToday, 3000);
  assert.equal(rows[0].dailyReached, true);
  assert.equal(rows[0].dailyPct, 100);
});

test('computeBookGoals: ohne Vortags-Snapshot → charsToday 0 (nicht optimistisch)', () => {
  const today = new Date('2026-06-26T12:00:00');
  const rows = computeBookGoals([
    { book_id: 1, chars: 15000, daily_goal_chars: 2000 },
  ], [], today);
  assert.equal(rows[0].charsToday, 0);
  assert.equal(rows[0].dailyReached, false);
});

test('computeBookGoals: Lösch-Edit heute → charsToday auf 0 geklemmt', () => {
  const today = new Date('2026-06-26T12:00:00');
  const history = [{ book_id: 1, recorded_at: '2026-06-25', chars: 12000 }];
  const rows = computeBookGoals([
    { book_id: 1, chars: 11000, daily_goal_chars: 2000 }, // live < Vortag
  ], history, today);
  assert.equal(rows[0].charsToday, 0);
});

test('computeBookGoals: kein Tagesziel (0) → hasDailyGoal false, charsToday trotzdem berechnet', () => {
  const today = new Date('2026-06-26T12:00:00');
  const history = [{ book_id: 1, recorded_at: '2026-06-25', chars: 12000 }];
  const rows = computeBookGoals([
    { book_id: 1, chars: 12800, goal_target_chars: 50000, daily_goal_chars: 0 },
  ], history, today);
  assert.equal(rows[0].hasDailyGoal, false);
  assert.equal(rows[0].dailyGoalChars, null);
  assert.equal(rows[0].dailyPct, null);
  assert.equal(rows[0].charsToday, 800); // informativ auch ohne Tagesziel
});

test('computeBookGoals: Tagesziel nie gesetzt (NULL) → Default eine Normseite, wie Header-Donut', () => {
  const today = new Date('2026-06-26T12:00:00');
  const history = [{ book_id: 1, recorded_at: '2026-06-25', chars: 12000 }];
  const rows = computeBookGoals([
    { book_id: 1, chars: 12750, goal_target_chars: 50000, daily_goal_chars: null },
  ], history, today);
  assert.equal(rows[0].hasDailyGoal, true);
  assert.equal(rows[0].dailyGoalChars, 1500);
  assert.equal(rows[0].dailyPct, 50);
});

test('computeBookGoals: ohne Ziel → none, kein Fortschritt', () => {
  const rows = computeBookGoals([
    { book_id: 1, chars: 12000, goal_target_chars: null, goal_deadline: null },
  ]);
  const r = rows[0];
  assert.equal(r.hasGoal, false);
  assert.equal(r.status, 'none');
  assert.equal(r.pct, null);
  assert.equal(r.goal, null);
  assert.equal(r.normpages, 8); // 12000 / 1500
});

test('computeBookGoals: leere Bücher ohne Ziel fallen raus, Ziel-Bücher zuerst', () => {
  const rows = computeBookGoals([
    { book_id: 1, chars: 0, goal_target_chars: null, goal_deadline: null },          // leer, kein Ziel → raus
    { book_id: 2, chars: 30000, goal_target_chars: null, goal_deadline: null },      // Inhalt, kein Ziel
    { book_id: 3, chars: 10000, goal_target_chars: 50000, goal_deadline: null },     // Ziel 20%
    { book_id: 4, chars: 40000, goal_target_chars: 50000, goal_deadline: null },     // Ziel 80%
  ]);
  assert.deepEqual(rows.map(r => r.book_id), [4, 3, 2]); // Ziele zuerst (nach %), dann Rest
});

test('computeBookGoals: is_finished wird als isFinished durchgereicht', () => {
  const rows = computeBookGoals([
    { book_id: 1, chars: 20000, goal_target_chars: null, goal_deadline: null, is_finished: 1 },
    { book_id: 2, chars: 20000, goal_target_chars: null, goal_deadline: null },
  ]);
  const byId = Object.fromEntries(rows.map(r => [r.book_id, r]));
  assert.equal(byId[1].isFinished, true);
  assert.equal(byId[2].isFinished, false);
});

// ── Chart-Granularitaet: bucketizeIso + aggregateByBucket ────────────────────
const { bucketizeIso, aggregateByBucket } = await import('../../public/js/cards/my-stats-compute.js');

test('bucketizeIso: day = Identitaet', () => {
  assert.equal(bucketizeIso('2026-06-29', 'day'), '2026-06-29');
});

test('bucketizeIso: week = Montag der Kalenderwoche', () => {
  // 2026-06-29 ist ein Montag → bleibt; 2026-07-05 ist ein Sonntag → Montag 2026-06-29
  assert.equal(bucketizeIso('2026-06-29', 'week'), '2026-06-29');
  assert.equal(bucketizeIso('2026-07-05', 'week'), '2026-06-29');
  assert.equal(bucketizeIso('2026-06-30', 'week'), '2026-06-29');
});

test('bucketizeIso: month = Monatserster', () => {
  assert.equal(bucketizeIso('2026-06-29', 'month'), '2026-06-01');
  assert.equal(bucketizeIso('2026-12-01', 'month'), '2026-12-01');
});

test('aggregateByBucket: day reicht sortiert durch', () => {
  const pts = [{ date: '2026-06-02', value: 5 }, { date: '2026-06-01', value: 3 }];
  assert.deepEqual(aggregateByBucket(pts, 'day', 'sum'), [
    { bucket: '2026-06-01', value: 3 },
    { bucket: '2026-06-02', value: 5 },
  ]);
});

test('aggregateByBucket: sum addiert Tageswerte im Bucket (Schreibzeit)', () => {
  const pts = [
    { date: '2026-06-29', value: 10 }, // Mo
    { date: '2026-06-30', value: 20 }, // Di → selbe Woche
    { date: '2026-07-06', value: 7 },  // Mo → naechste Woche
  ];
  assert.deepEqual(aggregateByBucket(pts, 'week', 'sum'), [
    { bucket: '2026-06-29', value: 30 },
    { bucket: '2026-07-06', value: 7 },
  ]);
});

test('aggregateByBucket: last nimmt juengsten Tageswert im Bucket (Snapshot)', () => {
  const pts = [
    { date: '2026-06-05', value: 1000 },
    { date: '2026-06-20', value: 1800 }, // juengster im Juni → maßgeblich
    { date: '2026-07-02', value: 2100 },
  ];
  assert.deepEqual(aggregateByBucket(pts, 'month', 'last'), [
    { bucket: '2026-06-01', value: 1800 },
    { bucket: '2026-07-01', value: 2100 },
  ]);
});

// ── Fertigstellungs-Prognose in computeBookGoals ─────────────────────────────
test('computeBookGoals: Prognose aus 30-Tage-Tempo', () => {
  const today = new Date('2026-06-29T12:00:00');
  // 1000 Zeichen/Tag: vor 30 Tagen 20000, heute 50000 → +30000/30. Ziel 110000 →
  // remaining 60000 → 60 Tage → fertig 2026-08-28.
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(30, today), chars: 20000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(0, today), chars: 50000 },
  ];
  const rows = computeBookGoals(
    [{ book_id: 1, chars: 50000, goal_target_chars: 110000, goal_deadline: null }],
    history, today);
  const r = rows[0];
  assert.equal(r.recentDailyChars, 1000);
  assert.equal(r.forecastDays, 60);
  assert.equal(r.forecastDate, '2026-08-28');
  assert.equal(r.forecastStalled, false);
  assert.equal(r.onTrack, null); // keine Frist
});

test('computeBookGoals: onTrack false wenn Prognose nach Frist liegt + requiredPerDay', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(30, today), chars: 20000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(0, today), chars: 50000 }, // 1000/Tag
  ];
  const rows = computeBookGoals(
    [{ book_id: 1, chars: 50000, goal_target_chars: 110000, goal_deadline: '2026-07-29' }],
    history, today);
  const r = rows[0];
  assert.equal(r.onTrack, false);            // fertig erst Ende August, Frist Ende Juli
  assert.equal(r.daysRemaining, 30);
  assert.equal(r.requiredPerDay, 2000);      // 60000 / 30
});

test('computeBookGoals: kein Tempo nach genug Verlauf → forecastStalled', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [{ book_id: 1, recorded_at: localIsoDaysAgo(20, today), chars: 50000 }];
  const rows = computeBookGoals(
    [{ book_id: 1, chars: 50000, goal_target_chars: 110000, goal_deadline: null }],
    history, today);
  const r = rows[0];
  assert.equal(r.recentDailyChars, 0);
  assert.equal(r.forecastStalled, true);
  assert.equal(r.forecastDate, null);
});

test('computeBookGoals: zu kurzer Verlauf ist kein «kein Tempo» (wie die Buch-Uebersicht)', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [{ book_id: 1, recorded_at: localIsoDaysAgo(2, today), chars: 50000 }];
  const [r] = computeBookGoals([{ book_id: 1, chars: 50000, goal_target_chars: 110000, goal_deadline: '2026-12-31' }], history, today);
  assert.equal(r.forecastStalled, false);
  assert.equal(r.forecastShort, true);
  assert.equal(r.onTrack, null);
});

test('computeBookGoals: ein Struktur-Sprung zaehlt nicht zum Tempo, 99,6 % sind nicht 100 %', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(30, today), chars: 10000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(11, today), chars: 25000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(10, today), chars: 275000 }, // eingefuegtes Kapitel
  ];
  const [r] = computeBookGoals([{ book_id: 1, chars: 290000, goal_target_chars: 291000 }], history, today);
  assert.equal(r.recentDailyChars, 1000);
  assert.equal(r.pct, 99);
  assert.equal(r.pctRaw, 99);
});

test('computeBookGoals: erreichtes Ziel → keine Prognose', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [
    { book_id: 1, recorded_at: isoDaysAgo(30), chars: 20000 },
    { book_id: 1, recorded_at: isoDaysAgo(0), chars: 50000 },
  ];
  const rows = computeBookGoals(
    [{ book_id: 1, chars: 50000, goal_target_chars: 40000, goal_deadline: null }],
    history, today);
  const r = rows[0];
  assert.equal(r.reached, true);
  assert.equal(r.forecastDate, null);
  assert.equal(r.forecastStalled, false);
});

test('computeBookGoals: Import am selben Tag zaehlt nicht als heute geschrieben', () => {
  const today = new Date('2026-06-29T12:00:00');
  // Vortag echter Snapshot 50000; heute 2000 geschrieben, dann 30000 importiert
  // (der Import-Sync schreibt die heutige Zeile mit Zaehler 30000).
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(1, today), chars: 50000, imported_chars: 0 },
    { book_id: 1, recorded_at: localIsoDaysAgo(0, today), chars: 82000, imported_chars: 30000 },
  ];
  const rows = computeBookGoals([{ book_id: 1, chars: 82000, daily_goal_chars: 1800 }], history, today);
  assert.equal(rows[0].charsToday, 2000);
  assert.equal(rows[0].dailyReached, true);
});

test('computeBookGoals: heute angelegtes Buch ohne Vortag zaehlt gegen 0', () => {
  const today = new Date('2026-06-29T12:00:00');
  const rows = computeBookGoals([{ book_id: 1, chars: 1200, created_at: '2026-06-29' }], [], today);
  assert.equal(rows[0].charsToday, 1200);
});

test('computeBookGoals: fertiges Buch → keine Prognose, kein noetiges Tempo', () => {
  const today = new Date('2026-06-29T12:00:00');
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(30, today), chars: 20000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(0, today), chars: 50000 },
  ];
  const rows = computeBookGoals(
    [{ book_id: 1, chars: 50000, goal_target_chars: 110000, goal_deadline: '2026-07-29', is_finished: 1 }],
    history, today);
  const r = rows[0];
  assert.equal(r.forecastDate, null);
  assert.equal(r.forecastStalled, false);
  assert.equal(r.requiredPerDay, null);
  assert.equal(r.paceByWindow, null);
});

test('computeBookGoals: Prognose-Spanne aus 7/30/90 Tagen', () => {
  const today = new Date('2026-06-29T12:00:00');
  // 90 T: 0 → 30 T: 60000 → 7 T: 76100 → heute 90000.
  // Tempo 90 T = 1000/T, 30 T = 1000/T, 7 T = ~1986/T.
  const history = [
    { book_id: 1, recorded_at: localIsoDaysAgo(90, today), chars: 0 },
    { book_id: 1, recorded_at: localIsoDaysAgo(30, today), chars: 60000 },
    { book_id: 1, recorded_at: localIsoDaysAgo(7, today), chars: 76100 },
    { book_id: 1, recorded_at: localIsoDaysAgo(0, today), chars: 90000 },
  ];
  const rows = computeBookGoals([{ book_id: 1, chars: 90000, goal_target_chars: 150000 }], history, today);
  const r = rows[0];
  assert.equal(r.forecastDays, 60);
  assert.deepEqual(r.forecastRange, { from: '2026-07-30', to: '2026-08-28' });
  assert.deepEqual(Object.keys(r.paceByWindow), ['7', '30', '90']);
});

// ── computeVolumeByCategory (Umfang nach Buch-Kategorie) ─────────────────────
test('computeVolumeByCategory: gruppiert + summiert je Kategorie, absteigend', () => {
  const groups = computeVolumeByCategory([
    { book_id: 1, chars: 30000, words: 5000, pages: 20, category: { id: 7, name: 'Krimi', color: '#f00' } },
    { book_id: 2, chars: 15000, words: 2000, pages: 10, category: { id: 7, name: 'Krimi', color: '#f00' } },
    { book_id: 3, chars: 60000, words: 9000, pages: 40, category: { id: 9, name: 'Sachbuch', color: null } },
  ]);
  assert.equal(groups.length, 2);
  // Sachbuch (60k) vor Krimi (45k).
  assert.equal(groups[0].categoryId, 9);
  assert.equal(groups[0].chars, 60000);
  assert.equal(groups[0].bookCount, 1);
  assert.equal(groups[1].categoryId, 7);
  assert.equal(groups[1].chars, 45000);
  assert.equal(groups[1].bookCount, 2);
  assert.equal(groups[1].normpages, 30); // 45000 / 1500
  assert.equal(groups[0].pct, 100);      // Spitzenreiter
});

test('computeVolumeByCategory: Sammel-Bucket ohne Kategorie steht zuletzt', () => {
  const groups = computeVolumeByCategory([
    { book_id: 1, chars: 10000, category: null },
    { book_id: 2, chars: 50000, category: { id: 3, name: 'Lyrik', color: '#0f0' } },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].categoryId, 3);
  assert.equal(groups[1].categoryId, null);
});

test('computeVolumeByCategory: leere Bücher (chars=0) zählen nicht', () => {
  const groups = computeVolumeByCategory([
    { book_id: 1, chars: 0, category: { id: 1, name: 'X', color: null } },
    { book_id: 2, chars: 5000, category: { id: 1, name: 'X', color: null } },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].bookCount, 1);
  assert.equal(groups[0].chars, 5000);
});

test('computeBookGoals: reicht category durch', () => {
  const rows = computeBookGoals([
    { book_id: 1, chars: 5000, category: { id: 2, name: 'Krimi', color: '#abc' } },
  ]);
  assert.deepEqual(rows[0].category, { id: 2, name: 'Krimi', color: '#abc' });
});

// ── Trend-/Session-/Prognose-Funktionen (my-stats-trends.js) ─────────────────
const { computePeriodComparison, computeSessionStats, computeOverallForecast,
        computeVocabTrend } =
  await import('../../public/js/cards/my-stats-trends.js');

test('computeSessionStats: Anzahl, Durchschnitt, laengste, pro aktivem Tag', () => {
  const s = computeSessionStats([
    { book_id: 1, date: '2026-06-01', seconds: 600 },
    { book_id: 1, date: '2026-06-01', seconds: 1800 }, // laengste, selber Tag
    { book_id: 2, date: '2026-06-02', seconds: 300 },
    { book_id: 2, date: '2026-06-03', seconds: 0 },    // 0s faellt raus
  ]);
  assert.equal(s.hasData, true);
  assert.equal(s.count, 3);
  assert.equal(s.avgSeconds, Math.round((600 + 1800 + 300) / 3));
  assert.equal(s.longestSeconds, 1800);
  assert.equal(s.longestDate, '2026-06-01');
  assert.equal(s.activeDays, 2);
  assert.equal(s.perActiveDay, 1.5);
});

test('computeSessionStats: leer → hasData false', () => {
  assert.equal(computeSessionStats([]).hasData, false);
  assert.equal(computeSessionStats([{ book_id: 1, date: '2026-06-01', seconds: 0 }]).hasData, false);
});

test('computePeriodComparison: Vorperiode gleich lang, davor liegend', () => {
  // 3-Tage-Fenster 2026-06-08..10; Vorperiode 06-05..07.
  const history = [
    { book_id: 1, recorded_at: '2026-06-04', chars: 1000, words: 100, page_count: 2 },
    { book_id: 1, recorded_at: '2026-06-07', chars: 1600, words: 160, page_count: 3 },
    { book_id: 1, recorded_at: '2026-06-10', chars: 2200, words: 220, page_count: 4 },
  ];
  const writing = [
    { book_id: 1, date: '2026-06-06', seconds: 1200 },
    { book_id: 1, date: '2026-06-09', seconds: 3600 },
  ];
  const c = computePeriodComparison(history, writing, '2026-06-08', '2026-06-10');
  assert.equal(c.available, true);
  assert.equal(c.days, 3);
  assert.equal(c.prevFrom, '2026-06-05');
  assert.equal(c.prevTo, '2026-06-07');
  // cur chars: end(<=06-10)=2200 minus base(< 06-08 → 06-07)=1600 → 600.
  assert.equal(c.chars.cur, 600);
  // prev chars: end(<=06-07)=1600 minus base(< 06-05 → 06-04)=1000 → 600.
  assert.equal(c.chars.prev, 600);
  assert.equal(c.chars.pct, 0);
  // Schreibzeit: cur = 3600 (06-09), prev = 1200 (06-06).
  assert.equal(c.writingSeconds.cur, 3600);
  assert.equal(c.writingSeconds.prev, 1200);
  assert.equal(c.writingSeconds.pct, 200);
  assert.equal(c.writingSeconds.dir, 1);
});

test('computePeriodComparison: pct null wenn Vorperiode leer', () => {
  const c = computePeriodComparison([], [{ book_id: 1, date: '2026-06-09', seconds: 600 }],
                                     '2026-06-08', '2026-06-10');
  assert.equal(c.writingSeconds.prev, 0);
  assert.equal(c.writingSeconds.pct, null);
  assert.equal(c.writingSeconds.dir, 1);
});

test('computePeriodComparison: unvollstaendiges Fenster → not available', () => {
  assert.equal(computePeriodComparison([], [], null, '2026-06-10').available, false);
  assert.equal(computePeriodComparison([], [], '2026-06-10', null).available, false);
});

test('computeOverallForecast: summiert Rest + Tempo, prognostiziert Datum', () => {
  const goals = [
    { hasGoal: true, reached: false, remainingChars: 30000, recentDailyChars: 1000 },
    { hasGoal: true, reached: false, remainingChars: 20000, recentDailyChars: 1000 },
    { hasGoal: true, reached: true,  remainingChars: 0,     recentDailyChars: 500 }, // erreicht → ignoriert
    { hasGoal: false },                                                              // kein Ziel → ignoriert
  ];
  const f = computeOverallForecast(goals, new Date('2026-06-10T12:00:00'));
  assert.equal(f.hasData, true);
  assert.equal(f.booksOpen, 2);
  assert.equal(f.remainingChars, 50000);
  assert.equal(f.dailyChars, 2000);
  assert.equal(f.stalled, false);
  assert.equal(f.forecastDays, 25); // 50000 / 2000
});

test('computeOverallForecast: kein Tempo → stalled', () => {
  const f = computeOverallForecast([
    { hasGoal: true, reached: false, remainingChars: 10000, recentDailyChars: 0 },
  ]);
  assert.equal(f.hasData, true);
  assert.equal(f.stalled, true);
  assert.equal(f.forecastDate, null);
});

test('computeOverallForecast: alle offenen Bücher zu jung → short, nicht stalled', () => {
  const short = { hasGoal: true, reached: false, remainingChars: 10000, recentDailyChars: 0, forecastShort: true };
  const f = computeOverallForecast([short]);
  assert.equal(f.short, true);
  assert.equal(f.stalled, false);
  // Winziges Tempo ergibt kein Datum: Grund bleibt der kurze Verlauf, wie in der Buchzeile.
  const winzig = computeOverallForecast([{ ...short, remainingChars: 200000, recentDailyChars: 10 }]);
  assert.equal(winzig.short, true);
  assert.equal(winzig.stalled, false);
  const mixed = computeOverallForecast([short, { ...short, forecastShort: false }]);
  assert.equal(mixed.short, false);
  assert.equal(mixed.stalled, true);
});

test('computeOverallForecast: keine offenen Ziele → hasData false', () => {
  assert.equal(computeOverallForecast([]).hasData, false);
  assert.equal(computeOverallForecast([{ hasGoal: true, reached: true, remainingChars: 0 }]).hasData, false);
});

test('computeVocabTrend: Summe unique_words + Trend ggue. ~30 Tagen', () => {
  const history = [
    { book_id: 1, recorded_at: isoDaysAgo(40), chars: 1000, unique_words: 500 },
    { book_id: 1, recorded_at: isoDaysAgo(1),  chars: 2000, unique_words: 900 },
    { book_id: 2, recorded_at: isoDaysAgo(1),  chars: 1000, unique_words: 300 },
  ];
  const v = computeVocabTrend(history);
  assert.equal(v.hasData, true);
  assert.equal(v.total, 1200);   // 900 + 300 (juengstes je Buch)
  assert.equal(v.trend, 1);      // gegen 500 vor ~30 Tagen gestiegen
});

test('computeVocabTrend: kein Wortschatz → hasData false', () => {
  assert.equal(computeVocabTrend([]).hasData, false);
});

// ── Regressionen (Review „Meine Statistik") ─────────────────────────────────
const C = await import('../../public/js/cards/my-stats-compute.js');
const T = await import('../../public/js/cards/my-stats-trends.js');
const { myStatsTrendMethods } = await import('../../public/js/cards/my-stats-trends-methods.js');
const { localIsoDate, configureAppTimezone, appTimezone } = await import('../../public/js/utils.js');

test('computeVolumeDelta: Historie reicht nicht vor den Zeitraum → Basis = erster Stand im Zeitraum, approximiert', () => {
  // „1 J": Buch existiert seit 2024, Snapshots nur ab T-364 (aelter geloescht).
  const today = localIsoDate();
  const from = C.isoAddDays(today, -364);
  const rows = [];
  for (let i = 364; i >= 1; i--) rows.push({ book_id: 1, recorded_at: C.isoAddDays(today, -i), chars: 500000 + (364 - i) * 100 });
  const detail = [{ book_id: 1, chars: 500000 + 363 * 100, words: 0, pages: 0, created_at: '2024-01-01' }];
  const v = C.computeVolumeDelta(rows, from, today, { booksDetail: detail, todayIso: today });
  assert.equal(v.chars, 363 * 100, 'Zuwachs seit dem ersten Stand, nicht der ganze Bestand');
  assert.equal(v.approximated, true);
  assert.deepEqual(v.approxBooks, [1]);
});

test('computeVolumeDelta: Basis = juengster Snapshot vor dem Fenster, auch aus der Monats-Ausduennung', () => {
  const rows = [
    { book_id: 1, recorded_at: '2025-08-31', chars: 1000 }, // Monatsend-Stand (ausgeduennt)
    { book_id: 1, recorded_at: '2025-10-20', chars: 1500 },
    { book_id: 1, recorded_at: '2026-10-01', chars: 4000 },
  ];
  const v = C.computeVolumeDelta(rows, '2025-10-05', '2026-10-01');
  assert.equal(v.chars, 3000, '4000 − 1000 (letzter Stand <= from−1)');
  assert.equal(v.approximated, true, 'Basis liegt 35 Tage vor from−1 (Monats-Historie) → Naeherung');
  // Tagesgenaue Basis (Luecke innerhalb der Toleranz) bleibt exakt.
  const near = C.computeVolumeDelta([...rows, { book_id: 1, recorded_at: '2025-10-02', chars: 1200 }], '2025-10-05', '2026-10-01');
  assert.equal(near.chars, 2800);
  assert.equal(near.approximated, false);
});

test('computeVolumeDelta: veralteter Endstand (Fenster endet in der Monats-Historie) → approximiert', () => {
  const rows = [
    { book_id: 1, recorded_at: '2024-01-31', chars: 1000 },
    { book_id: 1, recorded_at: '2024-02-29', chars: 2000 },
    { book_id: 1, recorded_at: '2024-03-31', chars: 3000 },
  ];
  const v = C.computeVolumeDelta(rows, '2024-02-01', '2024-03-15');
  assert.equal(v.chars, 1000, 'Endstand 2024-02-29 − Basis 2024-01-31');
  assert.equal(v.approximated, true);
});

test('computeVolumeDelta: Import-Zuwachs zaehlt nicht (Snapshot und Live-Stand)', () => {
  const today = localIsoDate();
  const rows = [
    { book_id: 1, recorded_at: C.isoAddDays(today, -40), chars: 1000, words: 100, page_count: 2 },
    // Import vor 5 Tagen: +50'000 Zeichen, Zaehler kumulativ ab da.
    { book_id: 1, recorded_at: C.isoAddDays(today, -6), chars: 51500, words: 5150, page_count: 12,
      imported_chars: 50000, imported_words: 5000, imported_pages: 10 },
    { book_id: 1, recorded_at: C.isoAddDays(today, -1), chars: 52000, words: 5200, page_count: 12,
      imported_chars: 50000, imported_words: 5000, imported_pages: 10 },
  ];
  const detail = [{ book_id: 1, chars: 52300, words: 5230, pages: 13, created_at: '2020-01-01' }];
  const v = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), today, { booksDetail: detail, todayIso: today });
  assert.equal(v.chars, 1300, 'Live 52300 − Import 50000 − Basis 1000');
  assert.equal(v.words, 130);
  assert.equal(v.pages, 1);
  const past = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), C.isoAddDays(today, -1), { booksDetail: detail, todayIso: today });
  assert.equal(past.chars, 1000);
});

test('computeVolumeDelta: importiertes neues Buch zaehlt im Zeitraum 0', () => {
  const today = localIsoDate();
  // seedImportBaseline: gestrige Zeile = Stand nach dem Import, Zaehler gleich.
  const rows = [
    { book_id: 3, recorded_at: C.isoAddDays(today, -1), chars: 80000, imported_chars: 80000 },
    { book_id: 3, recorded_at: today, chars: 80000, imported_chars: 80000 },
  ];
  const detail = [{ book_id: 3, chars: 80400, created_at: today }];
  const v = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), today, { booksDetail: detail, todayIso: today });
  assert.equal(v.chars, 400, 'nur das danach Geschriebene');
});

test('computeBookGoals: Tempo ohne Import-Zuwachs', () => {
  const today = localIsoDate();
  const rows = [
    { book_id: 1, recorded_at: C.isoAddDays(today, -30), chars: 10000 },
    { book_id: 1, recorded_at: C.isoAddDays(today, -1), chars: 73000, imported_chars: 60000 },
  ];
  const [g] = computeBookGoals([{ book_id: 1, chars: 73000, goal_target_chars: 200000 }], rows);
  // Vom Fensteranfang bis heute (Live-Stand), nicht bis zum juengsten Snapshot.
  assert.equal(g.paceDays, 30);
  assert.equal(g.recentDailyChars, 100);
});

test('carryForwardTotals: fehlende Zeile eines Buchs zaehlt mit dem letzten Stand', () => {
  const pts = C.carryForwardTotals([
    { book_id: 1, date: '2026-01-01', value: 100 },
    { book_id: 2, date: '2026-01-01', value: 50 },
    { book_id: 1, date: '2026-01-02', value: 120 }, // Buch 2: Sync fehlgeschlagen
    { book_id: 1, date: '2026-01-03', value: 130 },
    { book_id: 2, date: '2026-01-03', value: 70 },
    { book_id: 3, date: '2026-01-03', value: 5 },   // neues Buch
  ]);
  assert.deepEqual(pts, [
    { date: '2026-01-01', value: 150 },
    { date: '2026-01-02', value: 170 },
    { date: '2026-01-03', value: 205 },
  ]);
});

test('autoGranularity: Tag bis 90, Woche bis 730, darueber Monat', () => {
  assert.equal(C.autoGranularity(30), 'day');
  assert.equal(C.autoGranularity(90), 'day');
  assert.equal(C.autoGranularity(91), 'week');
  assert.equal(C.autoGranularity(730), 'week');
  assert.equal(C.autoGranularity(731), 'month');
});

test('computeWritingTimeGrid: Raster ohne Fenster-Serien, gleich wie computeWritingTimeStreak', () => {
  const rows = [{ book_id: 1, date: localIsoDate(), seconds: 600 }];
  const g = C.computeWritingTimeGrid(rows);
  const s = computeWritingTimeStreak(rows);
  assert.equal(g.weeks.length, 52);
  assert.deepEqual(g.weeks, s.weeks);
  assert.equal(g.currentStreak, undefined);
});

test('computeVolumeDelta: neues Buch ohne Anlagedatum vor dem Fenster → voller Zuwachs, nicht approximiert', () => {
  const today = localIsoDate();
  const rows = [{ book_id: 2, recorded_at: C.isoAddDays(today, -10), chars: 800 }];
  const detail = [{ book_id: 2, chars: 800, created_at: C.isoAddDays(today, -12) }];
  const v = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), today, { booksDetail: detail, todayIso: today });
  assert.equal(v.chars, 800);
  assert.equal(v.approximated, false);
});

test('computeVolumeDelta: Fenster bis heute zaehlt den Live-Stand (heutiger Snapshot fehlt noch)', () => {
  const today = localIsoDate();
  const rows = [
    { book_id: 1, recorded_at: C.isoAddDays(today, -40), chars: 1000, words: 100, page_count: 1 },
    { book_id: 1, recorded_at: C.isoAddDays(today, -1), chars: 3000, words: 300, page_count: 2 },
  ];
  const detail = [{ book_id: 1, chars: 3500, words: 350, pages: 3, created_at: '2020-01-01' }];
  const v = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), today, { booksDetail: detail, todayIso: today });
  assert.equal(v.chars, 2500, 'Live 3500 − Basis 1000');
  assert.equal(v.words, 250);
  assert.equal(v.pages, 2);
  assert.equal(v.usesLive, true);
  // Fenster, das vor heute endet, bleibt beim Snapshot.
  const past = C.computeVolumeDelta(rows, C.isoAddDays(today, -29), C.isoAddDays(today, -1), { booksDetail: detail, todayIso: today });
  assert.equal(past.chars, 2000);
});

test('computePeriodComparison: dieselbe Basis-Regel wie die Zeitraum-Kachel', () => {
  const today = localIsoDate();
  const rows = [];
  for (let i = 200; i >= 1; i--) rows.push({ book_id: 1, recorded_at: C.isoAddDays(today, -i), chars: 10000 + (200 - i) * 10 });
  const detail = [{ book_id: 1, chars: 10000 + 199 * 10, created_at: '2020-01-01' }];
  const from = C.isoAddDays(today, -364);
  const pc = T.computePeriodComparison(rows, [], from, today, { booksDetail: detail, todayIso: today });
  const vol = C.computeVolumeDelta(rows, from, today, { booksDetail: detail, todayIso: today });
  assert.equal(pc.chars.cur, vol.chars);
  assert.equal(pc.chars.cur, 199 * 10, 'nicht der Bestand von ~12’000');
  assert.equal(pc.approximated, true);
});

test('computeGoalAttainment: laengste Ziel-Serie reisst an Tagen ohne Eintrag', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(10), seconds: 3600 },
    { book_id: 1, date: isoDaysAgo(5), seconds: 3600 },
    { book_id: 1, date: isoDaysAgo(2), seconds: 3600 },
  ];
  const g = computeGoalAttainment(rows, 30, 0);
  assert.equal(g.longestStreak, 1, 'drei einzelne Tage sind keine 3er-Serie');
  assert.equal(g.daysHit, 3);
  assert.equal(g.currentStreak, 0, 'gestern verfehlt (kein Eintrag), heute offen');
});

test('computeBookGoals: junges Buch (< 30 Tage Historie) bekommt eine Prognose aus seinem aeltesten Snapshot', () => {
  const hist = [
    { book_id: 7, recorded_at: isoDaysAgo(10), chars: 10000 },
    { book_id: 7, recorded_at: isoDaysAgo(1), chars: 40000 },
  ];
  const [r] = computeBookGoals([{ book_id: 7, chars: 40000, goal_target_chars: 100000 }], hist);
  assert.equal(r.forecastStalled, false);
  assert.equal(r.paceDays, 10);
  assert.equal(r.recentDailyChars, 3000);
  assert.ok(r.forecastDate);
  const overall = T.computeOverallForecast([r]);
  assert.equal(overall.stalled, false);
  assert.ok(overall.dailyChars > 0);
});

test('computeWritingTimeStreak: Serien-Kennzahlen ueber das ganze Fenster, passend zu computeDerived', () => {
  const rows = [
    { book_id: 1, date: isoDaysAgo(500), seconds: 36000 }, // ausserhalb des 52-Wochen-Rasters
    { book_id: 1, date: isoDaysAgo(1), seconds: 600 },
  ];
  const s = computeWritingTimeStreak(rows);
  const d = computeDerived(rows);
  assert.equal(s.totalActiveDays, d.activeDays, 'gleicher Nenner wie der Tagesschnitt');
  assert.equal(s.totalActiveDays, 2);
  assert.equal(s.gridActiveDays, 1, 'Raster zeigt nur die letzten 52 Wochen');
  // Raster aus der vollen Reihe, Kennzahlen aus dem Fenster.
  const win = rows.filter(r => r.date >= isoDaysAgo(29));
  const w = computeWritingTimeStreak(rows, new Date(), win);
  assert.equal(w.totalActiveDays, 1);
  assert.equal(w.gridActiveDays, 1);
});

test('computeStreakStats: laengste Serie ueber Kalendertage, aktuelle endet heute oder gestern', () => {
  const m = new Map([['2026-05-01', 1], ['2026-05-02', 1], ['2026-05-04', 1], ['2026-05-05', 1], ['2026-05-06', 1], ['2026-05-08', 0]]);
  const s = C.computeStreakStats(m, '2026-05-07');
  assert.equal(s.longestStreak, 3);
  assert.equal(s.activeDays, 5);
  assert.equal(s.currentStreak, 3, 'heute (07.) offen, Serie 04.–06. laeuft');
});

test('computeMilestones: „1 Buch" zaehlt nur Buecher mit Inhalt', () => {
  const data = { chars: 0, words: 0, books: 2, books_detail: [{ book_id: 1, chars: 0 }, { book_id: 2, chars: 0 }] };
  const m = computeMilestones(data, { activeDays: 0 });
  assert.equal(m.achieved.find(a => a.category === 'books'), undefined);
  const m2 = computeMilestones({ ...data, books_detail: [{ book_id: 1, chars: 10 }, { book_id: 2, chars: 0 }] }, { activeDays: 0 });
  assert.deepEqual(m2.achieved.find(a => a.category === 'books'), { category: 'books', target: 1 });
});

test('resolveWindow: Preset N Tage = genau N Tage inkl. heute; vertauschtes Von/Bis wird getauscht', () => {
  const w30 = C.resolveWindow({ rangeDays: 30, todayIso: '2026-10-10' });
  assert.equal(C.isoDaysBetween(w30.from, w30.to) + 1, 30);
  assert.equal(w30.from, '2026-09-11');
  const w365 = C.resolveWindow({ rangeDays: 365, todayIso: '2026-10-10' });
  assert.equal(C.isoDaysBetween(w365.from, w365.to) + 1, 365);
  const sw = C.resolveWindow({ from: '2026-09-20', to: '2026-09-01', todayIso: '2026-10-10' });
  assert.deepEqual(sw, { active: true, from: '2026-09-01', to: '2026-09-20' });
  assert.deepEqual(C.resolveWindow({ todayIso: '2026-10-10' }), { active: false, from: null, to: null });
});

test('bucketRange: lueckenlose Achse fuer Tag/Woche/Monat', () => {
  assert.deepEqual(C.bucketRange('2026-01-30', '2026-02-02', 'day'), ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
  assert.deepEqual(C.bucketRange('2026-01-01', '2026-01-20', 'week'), ['2025-12-29', '2026-01-05', '2026-01-12', '2026-01-19']);
  assert.deepEqual(C.bucketRange('2025-11-15', '2026-02-03', 'month'), ['2025-11-01', '2025-12-01', '2026-01-01', '2026-02-01']);
  assert.deepEqual(C.bucketRange('2026-02-03', '2026-01-01', 'day'), []);
});

test('Heatmap-Ziel-Modus vergleicht Sekunden, nicht gerundete Minuten', () => {
  const ctx = { ...myStatsTrendMethods, myStatsStreakMode: 'goal', myStatsHasGoal: true,
                myStatsGoal: () => ({ goalMinutes: 30 }) };
  // 29:50 min rundet auf 30 — das Ziel ist trotzdem verfehlt (wie in der Ziel-Serie).
  assert.equal(ctx.myStatsStreakCellClass({ active: true, seconds: 1790, minutes: 30 }), 'overview-streak-cell--goal-miss');
  assert.equal(ctx.myStatsStreakCellClass({ active: true, seconds: 1800, minutes: 30 }), 'overview-streak-cell--goal-hit');
});

test('computeReadability / computeVocabTrend: Trend nur ueber Buecher, die zu beiden Zeitpunkten existierten', () => {
  const rows = [
    { book_id: 1, recorded_at: isoDaysAgo(40), chars: 1000, avg_flesch_de: 60, unique_words: 1000 },
    { book_id: 1, recorded_at: isoDaysAgo(1), chars: 1000, avg_flesch_de: 60, unique_words: 1000 },
    // Neues, sehr schweres Buch — darf den Trend nicht kippen.
    { book_id: 2, recorded_at: isoDaysAgo(2), chars: 50000, avg_flesch_de: 20, unique_words: 9000 },
  ];
  const r = computeReadability(rows);
  assert.equal(r.groups[0].fleschTrend, 0);
  assert.equal(r.groups[0].trendBooks, 1);
  assert.equal(r.refIso, isoDaysAgo(30));
  const v = T.computeVocabTrend(rows);
  assert.equal(v.total, 10000, 'Anzeige summiert alle Buecher');
  assert.equal(v.trend, 0, 'Trend ohne das neue Buch');
});

// ── Browser-TZ ≠ App-TZ ─────────────────────────────────────────────────────
// Browser in Kiritimati (UTC+14), App in Zuerich (UTC+2 im Sommer):
// 2026-05-20T21:30Z ist in Zuerich der 20. Mai 23:30, im Browser schon der 21.
async function withBrowserTz(tz, fn) {
  const prevTz = process.env.TZ, prevApp = appTimezone;
  process.env.TZ = tz;
  configureAppTimezone('Europe/Zurich');
  try { return await fn(); }
  finally {
    if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz;
    configureAppTimezone(prevApp);
  }
}
const TZ_NOW = new Date(Date.UTC(2026, 4, 20, 21, 30));

test('TZ: computeGoalAttainment rechnet „heute" im App-Datum, nicht im Browser-Datum', async () => {
  await withBrowserTz('Pacific/Kiritimati', () => {
    const rows = [{ book_id: 1, date: '2026-05-20', seconds: 3600 }, { book_id: 1, date: '2026-05-19', seconds: 3600 }];
    const g = computeGoalAttainment(rows, 30, null, TZ_NOW);
    assert.equal(g.reachedToday, true, 'heute = 20. Mai (Zuerich)');
    assert.equal(g.currentStreak, 2);
  });
});

test('TZ: computeReadability-Vergleichsstand = App-Datum − 30', async () => {
  await withBrowserTz('Pacific/Kiritimati', () => {
    const r = computeReadability([{ book_id: 1, recorded_at: '2026-05-01', chars: 10, avg_flesch_de: 50 }], TZ_NOW);
    assert.equal(r.refIso, '2026-04-20');
  });
});

test('computeOverallForecast: fertige Buecher zaehlen nicht, Spanne aus den Fenstern', () => {
  const goals = [
    { hasGoal: true, reached: false, isFinished: false, remainingChars: 30000, recentDailyChars: 1000,
      paceByWindow: { 7: 2000, 30: 1000, 90: 500 } },
    { hasGoal: true, reached: false, isFinished: true, remainingChars: 90000, recentDailyChars: 0, paceByWindow: null },
  ];
  const f = computeOverallForecast(goals, new Date('2026-06-10T12:00:00'));
  assert.equal(f.booksOpen, 1);
  assert.equal(f.remainingChars, 30000);
  assert.equal(f.forecastDate, '2026-07-10');
  assert.deepEqual(f.range, { from: '2026-06-25', to: '2026-08-09' });
});

test('withLiveToday: Live-Punkt fuer heute, Wortformen/Kapitel aus dem juengsten Snapshot', async () => {
  const { withLiveToday } = await import('../../public/js/cards/my-stats-compute.js');
  const hist = [
    { book_id: 1, recorded_at: '2026-06-28', chars: 1000, words: 150, page_count: 3, chapter_count: 2, unique_words: 90 },
    { book_id: 1, recorded_at: '2026-06-29', chars: 1500, words: 200, page_count: 3, chapter_count: 2, unique_words: 95, imported_chars: 0 },
  ];
  const out = withLiveToday(hist, [
    { book_id: 1, chars: 1800, words: 260, pages: 4 },
    { book_id: 2, chars: 0, words: 0, pages: 0 },     // leer, ohne Snapshot → draussen
  ], '2026-06-30');
  assert.equal(out.length, 3);
  const today = out.at(-1);
  assert.deepEqual([today.recorded_at, today.chars, today.words, today.page_count, today.chapter_count, today.unique_words],
    ['2026-06-30', 1800, 260, 4, 2, 95]);
  // Vorhandene heutige Zeile (Import-Sync) wird ersetzt, nicht verdoppelt.
  const again = withLiveToday([...hist, { book_id: 1, recorded_at: '2026-06-30', chars: 1700 }],
    [{ book_id: 1, chars: 1800, words: 260, pages: 4 }], '2026-06-30');
  assert.equal(again.filter(r => r.recorded_at === '2026-06-30').length, 1);
  assert.equal(again.at(-1).chars, 1800);
});

test('computeSessionStats: Buchwechsel in einer Sitzung zaehlt als eine, Median statt Schnitt', async () => {
  const { computeSessionStats, mergeSessionsAcrossBooks } = await import('../../public/js/cards/my-stats-trends.js');
  const rows = [
    // 09:00–09:30 Buch 1, 09:35–09:40 Buch 2 (5 min Pause) → eine Sitzung, 35 min.
    { book_id: 1, date: '2026-06-01', seconds: 1800, started_at: '2026-06-01T07:00:00Z', ended_at: '2026-06-01T07:30:00Z' },
    { book_id: 2, date: '2026-06-01', seconds: 300,  started_at: '2026-06-01T07:35:00Z', ended_at: '2026-06-01T07:40:00Z' },
    // 14:00 nach langer Pause → neue Sitzung, 2 min.
    { book_id: 1, date: '2026-06-01', seconds: 120,  started_at: '2026-06-01T12:00:00Z', ended_at: '2026-06-01T12:02:00Z' },
    // Folgetag, 4 min.
    { book_id: 1, date: '2026-06-02', seconds: 240,  started_at: '2026-06-02T07:00:00Z', ended_at: '2026-06-02T07:04:00Z' },
  ];
  assert.deepEqual(mergeSessionsAcrossBooks(rows).map(r => r.seconds), [2100, 120, 240]);
  const s = computeSessionStats(rows);
  assert.equal(s.count, 3);
  assert.equal(s.medianSeconds, 240);
  assert.equal(s.avgSeconds, 820);
  assert.equal(s.perActiveDay, 1.5);
});

test('computeWeekdayGoalRate: Nenner sind alle Kalendertage bis gestern, heute zaehlt nicht', async () => {
  const { computeWeekdayGoalRate } = await import('../../public/js/cards/my-stats-compute.js');
  // 2026-06-01 ist ein Montag. Ziel 30 min. Zwei Wochen Mo..So bis 2026-06-14;
  // heute = 2026-06-15 (Mo) mit 60 min zaehlt nicht.
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 1800 }, // Mo Treffer
    { book_id: 1, date: '2026-06-08', seconds: 600 },  // Mo verfehlt
    { book_id: 2, date: '2026-06-08', seconds: 600 },  // … auch summiert nur 20 min
    { book_id: 1, date: '2026-06-03', seconds: 2400 }, // Mi Treffer
    { book_id: 1, date: '2026-06-15', seconds: 3600 }, // heute
  ];
  const r = computeWeekdayGoalRate(rows, 30, null, null, new Date('2026-06-15T12:00:00'));
  assert.deepEqual(r[0], { dow: 0, days: 2, hits: 1, pct: 50 });
  assert.deepEqual(r[2], { dow: 2, days: 2, hits: 1, pct: 50 });
  assert.deepEqual(r[6], { dow: 6, days: 2, hits: 0, pct: 0 });
  assert.equal(computeWeekdayGoalRate(rows, 0), null);
});

test('computeWeekdayGoalRate: Nenner ab max(Zeitraum-Beginn, erster Schreibtag)', async () => {
  const { computeWeekdayGoalRate } = await import('../../public/js/cards/my-stats-compute.js');
  // Zeitraum ab 2026-01-01, erster Schreibtag 2026-06-01 (Mo). Heute 2026-06-15:
  // Nenner sind nur die zwei Wochen ab dem ersten Schreibtag, nicht fuenf Monate.
  const rows = [
    { book_id: 1, date: '2026-06-01', seconds: 1800 },
    { book_id: 1, date: '2026-06-08', seconds: 1800 },
  ];
  const today = new Date('2026-06-15T12:00:00');
  const r = computeWeekdayGoalRate(rows, 30, '2026-01-01', null, today);
  assert.deepEqual(r[0], { dow: 0, days: 2, hits: 2, pct: 100 });
  assert.deepEqual(r[6], { dow: 6, days: 2, hits: 0, pct: 0 });
  // Erster Schreibtag aus der ganzen Reihe (opts) gewinnt vor den Zeilen.
  const r2 = computeWeekdayGoalRate(rows, 30, '2026-01-01', null, today, { firstActiveIso: '2026-05-25' });
  assert.deepEqual(r2[0], { dow: 0, days: 3, hits: 2, pct: 67 });
  // Zeitraum-Beginn nach dem ersten Schreibtag: Zeitraum gilt.
  const r3 = computeWeekdayGoalRate(rows, 30, '2026-06-08', null, today, { firstActiveIso: '2026-05-25' });
  assert.deepEqual(r3[0], { dow: 0, days: 1, hits: 1, pct: 100 });
});

test('withLiveToday: vorhandene heutige Zeile (Import-Sync) liefert Kapitel/Wortformen, nicht der Vortag', async () => {
  const { withLiveToday } = await import('../../public/js/cards/my-stats-compute.js');
  const hist = [
    { book_id: 1, recorded_at: '2026-06-29', chars: 100, words: 20, page_count: 1, chapter_count: 2, unique_words: 50 },
    // Heute importiert: der Import-Sync schrieb die heutige Zeile mit frischen Werten.
    { book_id: 1, recorded_at: '2026-06-30', chars: 900, words: 150, page_count: 9, chapter_count: 9, unique_words: 400, imported_chars: 800 },
    // Neues Buch, heute angelegt und importiert: nur die heutige Zeile.
    { book_id: 2, recorded_at: '2026-06-30', chars: 500, words: 80, page_count: 5, chapter_count: 5, unique_words: 300, imported_chars: 500 },
  ];
  const out = withLiveToday(hist, [
    { book_id: 1, chars: 950, words: 160, pages: 9 },
    { book_id: 2, chars: 500, words: 80, pages: 5 },
  ], '2026-06-30');
  const today = new Map(out.filter(r => r.recorded_at === '2026-06-30').map(r => [r.book_id, r]));
  assert.equal(today.size, 2);
  assert.deepEqual([today.get(1).chars, today.get(1).chapter_count, today.get(1).unique_words, today.get(1).imported_chars],
    [950, 9, 400, 800]);
  assert.deepEqual([today.get(2).chars, today.get(2).chapter_count, today.get(2).unique_words], [500, 5, 300]);
});

test('computeBookGoals: «Heute» ist Naeherung, wenn der Vergleichsstand aelter als gestern ist oder fehlt', async () => {
  const { computeBookGoals } = await import('../../public/js/cards/my-stats-compute.js');
  const now = new Date('2026-06-10T12:00:00');
  const hist = [
    { book_id: 1, recorded_at: '2026-06-09', chars: 1000 },  // gestern → exakt
    { book_id: 2, recorded_at: '2026-06-06', chars: 1000 },  // Sync ausgefallen → seit 06.06.
  ];
  const rows = computeBookGoals([
    { book_id: 1, chars: 1500 },
    { book_id: 2, chars: 1500 },
    { book_id: 3, chars: 800, created_at: '2026-06-10' },    // heute angelegt → gegen 0, exakt
    { book_id: 4, chars: 900, created_at: '2026-05-01' },    // kein Stand vor heute → nicht messbar
  ], hist, now);
  const by = new Map(rows.map(r => [r.book_id, r]));
  assert.deepEqual([by.get(1).charsToday, by.get(1).todayApprox, by.get(1).todaySince], [500, false, '2026-06-09']);
  assert.deepEqual([by.get(2).charsToday, by.get(2).todayApprox, by.get(2).todaySince], [500, true, '2026-06-06']);
  assert.deepEqual([by.get(3).charsToday, by.get(3).todayApprox, by.get(3).todaySince], [800, false, null]);
  assert.deepEqual([by.get(4).charsToday, by.get(4).todayApprox, by.get(4).todaySince], [0, true, null]);
});

test('computeHourCoverage: Hinweis nur, wenn im Zeitraum Stunden ohne Tag fehlen koennen', async () => {
  const { computeHourCoverage } = await import('../../public/js/cards/my-stats-compute.js');
  const byHour = [{ hour: 9, seconds: 5000 }];                 // gesamt inkl. Altbestand ohne Tag
  const byDay = [{ date: '2026-06-05', hour: 9, seconds: 1000 }];
  assert.equal(computeHourCoverage(byHour, byDay, { active: false, from: null }), null, 'ohne Zeitraum: gesamt ist vollstaendig');
  assert.deepEqual(computeHourCoverage(byHour, byDay, { active: true, from: '2026-06-01' }), { since: '2026-06-05' });
  assert.deepEqual(computeHourCoverage(byHour, byDay, { active: true, from: null }), { since: '2026-06-05' }, 'nur Bis-Datum');
  assert.equal(computeHourCoverage(byHour, byDay, { active: true, from: '2026-06-05' }), null, 'Zeitraum ab Erfassungsbeginn');
  assert.deepEqual(computeHourCoverage(byHour, [], { active: true, from: '2026-06-01' }), { since: null }, 'noch nichts je Tag');
  assert.equal(computeHourCoverage([{ hour: 9, seconds: 1000 }], byDay, { active: true, from: '2026-01-01' }), null, 'kein Altbestand');
});
