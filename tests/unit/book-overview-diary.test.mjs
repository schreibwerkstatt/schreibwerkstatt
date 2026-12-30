// Tests für die Tagebuch-Tiles (book-overview/diary.js): Lücken & Konsistenz
// + Wochentag-Rhythmus. Compute-Bodies sind pure (kein `this`, kein Alpine) —
// direkt gegen synthetische Datums-/tokEsts-Sets prüfbar.
import test from 'node:test';
import assert from 'node:assert/strict';

// diary.js liest window.__app?.uiLocale; minimal stubben vor Import.
globalThis.window = { __app: { uiLocale: 'de' } };

const { bookOverviewMethods: M } = await import('../../public/js/book-overview.js');

test('_diaryEntryDates: ein Datum je Eintrag, sortiert', () => {
  const pages = [
    { id: 1, name: '2024-03-02' },
    { id: 2, name: '2024-03-01 Notiz' },
    { id: 3, name: '2024-03-02 zweiter Eintrag' }, // zweiter Eintrag desselben Tags
    { id: 4, name: 'Kapitel 1' },                  // nicht datiert
  ];
  assert.deepEqual(M._diaryEntryDates(pages), ['2024-03-01', '2024-03-02', '2024-03-02']);
});

test('_computeDiaryGapsConsistency: leeres Set', () => {
  const r = M._computeDiaryGapsConsistency([], '2024-03-10');
  assert.equal(r.daysSinceLast, null);
  assert.equal(r.longestGap, 0);
  assert.equal(r.currentStreak, 0);
  assert.equal(r.entriesThisMonth, 0);
  assert.equal(r.entriesPrevMonth, 0);
});

test('_computeDiaryGapsConsistency: einzelner Eintrag heute', () => {
  const r = M._computeDiaryGapsConsistency(['2024-03-10'], '2024-03-10');
  assert.equal(r.daysSinceLast, 0);
  assert.equal(r.currentStreak, 1);
  assert.equal(r.longestGap, 0);
  assert.equal(r.entriesThisMonth, 1);
});

test('_computeDiaryGapsConsistency: Streak über Monatsgrenze (Schaltjahr)', () => {
  const dates = ['2024-02-29', '2024-03-01', '2024-03-02'];
  const r = M._computeDiaryGapsConsistency(dates, '2024-03-02');
  assert.equal(r.currentStreak, 3);
  assert.equal(r.daysSinceLast, 0);
  assert.equal(r.longestGap, 0, 'lückenlos geschrieben: kein Tag fehlt');
});

test('_computeDiaryGapsConsistency: Streak endet gestern (heute noch nichts)', () => {
  const r = M._computeDiaryGapsConsistency(['2024-03-08', '2024-03-09'], '2024-03-10');
  assert.equal(r.currentStreak, 2);
  assert.equal(r.daysSinceLast, 1);
});

test('_computeDiaryGapsConsistency: Lücke + this/prev-Month-Zählung', () => {
  const dates = ['2024-01-31', '2024-02-15', '2024-03-01', '2024-03-10'];
  const r = M._computeDiaryGapsConsistency(dates, '2024-03-10');
  assert.equal(r.longestGap, 14);       // Feb 1–14 ohne Eintrag
  assert.equal(r.entriesThisMonth, 2);  // 03-01, 03-10
  assert.equal(r.entriesPrevMonth, 1);  // 02-15
});

test('_computeDiaryGapsConsistency: Streak gebrochen (heute & gestern leer)', () => {
  const r = M._computeDiaryGapsConsistency(['2024-03-01', '2024-03-02'], '2024-03-10');
  assert.equal(r.currentStreak, 0);
});

test('_computeDiaryWeekdayRhythm: Wochentag-Zuordnung TZ-aware (kein Off-by-one)', () => {
  // 2024-01-01 ist ein Montag (jsDay 1), 01-07 ein Sonntag (jsDay 0).
  const entries = [
    { iso: '2024-01-01', chars: 100 }, // Mo
    { iso: '2024-01-02', chars: 50 },  // Di
    { iso: '2024-01-08', chars: 30 },  // Mo
    { iso: '2024-01-07', chars: 10 },  // So
  ];
  const rows = M._computeDiaryWeekdayRhythm(entries, true); // Mo-first
  assert.equal(rows[0].jsDay, 1);
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].chars, 130);
  assert.equal(rows[6].jsDay, 0); // Sonntag als letzte Spalte
  assert.equal(rows[6].count, 1);
});

test('_computeDiaryWeekdayRhythm: Sun-first-Reihenfolge (en) + leeres Set', () => {
  const rows = M._computeDiaryWeekdayRhythm([], false);
  assert.equal(rows.length, 7);
  assert.equal(rows[0].jsDay, 0); // Sonntag zuerst
  assert.equal(rows[0].pct, 0);
});

test('_computeDiaryWeekdayRhythm: pct-Skalierung relativ zum Maximum', () => {
  const entries = [
    { iso: '2024-01-01', chars: 0 }, { iso: '2024-01-08', chars: 0 }, { iso: '2024-01-15', chars: 0 }, // 3× Mo
    { iso: '2024-01-02', chars: 0 }, // 1× Di
  ];
  const rows = M._computeDiaryWeekdayRhythm(entries, true);
  assert.equal(rows[0].count, 3);
  assert.equal(rows[0].pct, 100);
  assert.equal(rows[1].count, 1);
  assert.equal(rows[1].pct, 33);
});

test('_computeDiaryGapsConsistency: vorausdatierte Einträge zählen nicht für Lücke und letzten Eintrag', () => {
  const r = M._computeDiaryGapsConsistency(['2024-03-01', '2024-03-05', '2025-01-01'], '2024-03-10');
  assert.equal(r.daysSinceLast, 5);
  assert.equal(r.longestGap, 3);
  assert.equal(M._computeDiaryGapsConsistency(['2025-01-01'], '2024-03-10').daysSinceLast, null);
});

test('_computeDiaryGapsConsistency: mehrere Abschnitte an einem Tag sind mehrere Einträge', () => {
  const r = M._computeDiaryGapsConsistency(['2024-02-10', '2024-02-10', '2024-03-09', '2024-03-10', '2024-03-10'], '2024-03-10');
  assert.equal(r.entriesThisMonth, 3);
  assert.equal(r.entriesPrevMonth, 2);
  assert.equal(r.currentStreak, 2, 'die Serie rechnet weiter in Tagen');
});

test('Wochentag: unvollständige Umfänge ergeben keine Zeichenzahl, auch keine 0', () => {
  const rows = M._computeDiaryWeekdayRhythm([{ iso: '2024-01-01', chars: 100 }, { iso: '2024-01-08', chars: null }, { iso: '2024-01-02', chars: 5 }], true);
  assert.equal(rows[0].chars, null);
  assert.equal(rows[0].count, 2);
  assert.equal(rows[1].chars, 5);
  const prev = window.__app;
  window.__app = { tn: (k, n, p) => [k, n, p?.chars].join('|') };
  try {
    const ctx = { ...M, _fmtNum: String };
    assert.equal(ctx.diaryWeekdayTip(rows[0]), 'rueckblick.entries|2|');
    assert.equal(ctx.diaryWeekdayTip(rows[1]), 'overview.diary.weekdayTip|1|5');
  } finally { window.__app = prev; }
});

test('Rückblick-Heatmap: Leertext nur nach geladenem Teil', () => {
  const prev = window.__app;
  window.__app = { t: (k) => k };
  const text = (cov, errors = []) => ({ ...M, overviewRueckblickHeatmap: () => M._computeRueckblickHeatmap(cov), overviewRueckblickCoverage: cov, overviewLoadErrors: errors }).rueckblickHeatmapEmptyText();
  try {
    assert.equal(text({ months: {}, years: {}, minYear: null, maxYear: null }), 'overview.rueckblickHeatmap.empty');
    assert.equal(text(null, ['rueckblick']), 'overview.rueckblickHeatmap.loadError');
    assert.equal(text(null, ['overview']), 'overview.rueckblickHeatmap.loadError');
    assert.equal(text(null), '', 'lädt noch');
    assert.equal(text({ months: { '2024-01': { entries: 1 } }, years: {}, minYear: 2024, maxYear: 2024 }), '');
  } finally { window.__app = prev; }
});
