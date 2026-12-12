// Schreibsprint: reine Rechnung (public/js/sprint.js) — Fortschritt, Bilanz,
// Uhr, Statistik-Kachel. Doku: docs/my-stats.md#sprints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sprintProgress, sprintResult, formatSprintClock, computeSprintStats, SPRINT_MIN_SECONDS,
} from '../../public/js/sprint.js';

const START = '2026-12-12T10:00:00.000Z';
const at = (sec) => Date.parse(START) + sec * 1000;

test('Zeitziel: Rest, Prozent und Ende bei abgelaufener Zeit', () => {
  const s = { startedAt: START, plannedSeconds: 600, goalChars: null, charsStart: 1000 };
  const mid = sprintProgress(s, 1300, at(300));
  assert.equal(mid.remaining, 300);
  assert.equal(mid.pct, 50);
  assert.equal(mid.chars, 300);
  assert.equal(mid.done, false);
  const end = sprintProgress(s, 1300, at(700));
  assert.equal(end.remaining, 0);
  assert.equal(end.timeUp, true);
  assert.equal(end.done, true);
});

test('Zeichenziel: Prozent aus den Zeichen, fertig erst beim Erreichen', () => {
  const s = { startedAt: START, plannedSeconds: null, goalChars: 1000, charsStart: 5000 };
  const p = sprintProgress(s, 5250, at(120));
  assert.equal(p.remaining, null);
  assert.equal(p.pct, 25);
  assert.equal(p.done, false);
  assert.equal(sprintProgress(s, 6000, at(900)).done, true);
});

test('Netto: Löschen zieht ab, Prozent bleibt bei 0', () => {
  const s = { startedAt: START, plannedSeconds: null, goalChars: 1000, charsStart: 5000 };
  const p = sprintProgress(s, 4800, at(60));
  assert.equal(p.chars, -200);
  assert.equal(p.pct, 0);
  assert.equal(p.goalReached, false);
});

test('Unbekannte Live-Zeichen (anderes Buch): keine Zeichen, kein Zielabschluss', () => {
  const s = { startedAt: START, plannedSeconds: null, goalChars: 10, charsStart: 0 };
  const p = sprintProgress(s, null, at(60));
  assert.equal(p.chars, null);
  assert.equal(p.done, false);
});

test('Bilanz: Zeichen pro Stunde und Ziel', () => {
  assert.deepEqual(
    sprintResult({ seconds: 1800, plannedSeconds: 1500, goalChars: null, charsStart: 100, charsEnd: 1100 }),
    { seconds: 1800, chars: 1000, perHour: 2000, goalReached: true });
  const early = sprintResult({ seconds: 600, plannedSeconds: 1500, goalChars: null, charsStart: 0, charsEnd: 50 });
  assert.equal(early.goalReached, false);
  const chars = sprintResult({ seconds: 600, plannedSeconds: null, goalChars: 500, charsStart: 0, charsEnd: 499 });
  assert.equal(chars.goalReached, false);
  assert.equal(sprintResult({ seconds: SPRINT_MIN_SECONDS - 1, plannedSeconds: 60, goalChars: null, charsStart: 0, charsEnd: 10 }).perHour, null);
});

test('Uhr: m:ss und h:mm:ss', () => {
  assert.equal(formatSprintClock(0), '0:00');
  assert.equal(formatSprintClock(65), '1:05');
  assert.equal(formatSprintClock(3725), '1:02:05');
  assert.equal(formatSprintClock(-5), '0:00');
});

test('Statistik: Median, Ziel-Quote, bester Sprint; zu kurze zählen nicht', () => {
  const row = (seconds, chars, extra = {}) => ({ seconds, chars_start: 0, chars_end: chars, planned_seconds: null, goal_chars: null, ...extra });
  const st = computeSprintStats([
    row(1800, 600, { goal_chars: 500, date: '2026-12-01' }),      // 1200/h, erreicht
    row(3600, 1500, { goal_chars: 2000, date: '2026-12-02' }),    // 1500/h, verfehlt
    row(900, 900, { planned_seconds: 900, date: '2026-12-03' }),  // 3600/h, erreicht
    row(30, 5000),                                                // zu kurz
  ]);
  assert.equal(st.hasData, true);
  assert.equal(st.count, 3);
  assert.equal(st.totalChars, 3000);
  assert.equal(st.medianPerHour, 1500);
  assert.equal(st.goalRatePct, 67);
  assert.deepEqual(st.best, { chars: 1500, perHour: 1500, date: '2026-12-02' });
  assert.deepEqual(computeSprintStats([]), { hasData: false });
});
