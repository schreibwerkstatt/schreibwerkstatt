// Schreibsprint: reine Rechnung (public/js/sprint.js) — Fortschritt, Bilanz,
// Uhr, Statistik-Kachel. Doku: docs/my-stats.md#sprints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sprintProgress, sprintResult, formatSprintClock, computeSprintStats, SPRINT_MIN_SECONDS,
  SPRINT_MAX_SECONDS, sprintEndMs, parseStoredSprint, addSprintChars,
  clampSprintMinutes, nudgeSprintMinutes, dialAngleDelta, sprintDialGeometry,
  SPRINT_DEFAULT_MINUTES, SPRINT_MAX_MINUTES,
} from '../../public/js/sprint.js';
import { readFileSync } from 'node:fs';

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

test('100 % steht erst am Ziel, nie aufgerundet davor', () => {
  const zeichen = { startedAt: START, plannedSeconds: null, goalChars: 1000, charsStart: 5000 };
  assert.equal(sprintProgress(zeichen, 5999, at(60)).pct, 99);
  assert.equal(sprintProgress(zeichen, 6000, at(60)).pct, 100);
  const zeit = { startedAt: START, plannedSeconds: 600, goalChars: null, charsStart: 0 };
  assert.equal(sprintProgress(zeit, 0, at(599)).pct, 99);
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

// ── Gespeicherter Sprint (localStorage `sw_sprint`) ──
test('Gespeicherter Sprint: Buch-ID als String (nav.selectedBookId) überlebt den Reload', () => {
  const raw = JSON.stringify({ bookId: '42', startedAt: START, plannedSeconds: 900, goalChars: null, charsStart: 100, ownChars: 12, user: 'a@b.c' });
  const s = parseStoredSprint(raw);
  assert.ok(s, 'String-ID darf den Sprint nicht verwerfen');
  assert.equal(s.bookId, '42');
  assert.equal(s.ownChars, 12);
  assert.equal(parseStoredSprint(JSON.stringify({ bookId: 42, startedAt: START, charsStart: 0 })).bookId, '42');
  assert.equal(parseStoredSprint(JSON.stringify({ bookId: 42, startedAt: START, charsStart: 0 })).ownChars, 0, 'Altstand ohne ownChars');
  assert.equal(parseStoredSprint(JSON.stringify({ bookId: 'x', startedAt: START, charsStart: 0 })), null);
  assert.equal(parseStoredSprint(JSON.stringify({ bookId: '', startedAt: START, charsStart: 0 })), null);
  assert.equal(parseStoredSprint(JSON.stringify({ bookId: '3', startedAt: 'nie', charsStart: 0 })), null);
  assert.equal(parseStoredSprint('{kaputt'), null);
  assert.equal(parseStoredSprint(null), null);
});

// ── Ende eines Sprints ──
test('Ende: Zeit-Sprint endet spätestens mit der geplanten Zeit, auch nach langer Abwesenheit', () => {
  const s = { startedAt: START, plannedSeconds: 1500 };
  assert.equal(sprintEndMs(s, at(600)), at(600), 'vorzeitig beendet: jetzt');
  assert.equal(sprintEndMs(s, at(3600)), at(1500), 'Tab eine Stunde zu: Ende = Start + 25 min');
  assert.equal(sprintEndMs(s, at(1560)), at(1500), 'gedrosselter Hintergrund-Tab: keine Überzeit');
});

test('Ende: Zeichen-Sprint ohne Zeitlimit endet spätestens nach der Server-Obergrenze', () => {
  const s = { startedAt: START, plannedSeconds: null, goalChars: 1000 };
  assert.equal(sprintEndMs(s, at(600)), at(600));
  assert.equal(sprintEndMs(s, at(SPRINT_MAX_SECONDS + 3600)), at(SPRINT_MAX_SECONDS));
  const p = sprintProgress({ ...s, charsStart: 0 }, 10, at(SPRINT_MAX_SECONDS));
  assert.equal(p.done, true, 'an der Obergrenze beendet sich der Sprint selbst');
  assert.equal(sprintProgress({ ...s, charsStart: 0 }, 10, at(SPRINT_MAX_SECONDS - 1)).done, false);
});

test('Obergrenze deckt sich mit dem Server', () => {
  const src = readFileSync(new URL('../../routes/usersettings/sprints.js', import.meta.url), 'utf8');
  assert.match(src, /MAX_SECONDS = 12 \* 3600/);
  assert.equal(SPRINT_MAX_SECONDS, 12 * 3600);
});

// ── Eigene Saves ──
test('Eigene Zeichen: nur Saves im Sprint-Buch zählen, Löschen zieht ab', () => {
  const r = { bookId: '7', startedAt: START, charsStart: 100, ownChars: 0 };
  assert.equal(addSprintChars(r, '7', 120).ownChars, 120);
  assert.equal(addSprintChars(r, 7, -20).ownChars, -20, 'Zahl und String gleich');
  assert.equal(addSprintChars(r, '8', 50), null, 'anderes Buch: keine Änderung');
  assert.equal(addSprintChars(r, '7', 0), null, 'kein Delta: keine Änderung');
  assert.equal(addSprintChars(null, '7', 5), null);
  assert.equal(r.ownChars, 0, 'Eingabe bleibt unverändert');
});

test('Zeit-Ziel im Text über tn(): «1 Minute» statt «1 Minuten»', () => {
  for (const loc of ['de', 'en']) {
    const msgs = JSON.parse(readFileSync(new URL(`../../public/js/i18n/${loc}.json`, import.meta.url), 'utf8'));
    assert.ok(msgs['sprint.goalTimeOne'], `${loc}: sprint.goalTimeOne`);
    assert.match(msgs['sprint.goalTime'], /\{n\}/, `${loc}: Platzhalter {n} für tn()`);
  }
});

test('Timer-Rad: Default 30, Rast auf 5er, Grenzen 1…Max', () => {
  assert.equal(SPRINT_DEFAULT_MINUTES, 30);
  assert.equal(nudgeSprintMinutes(30, 1), 35);
  assert.equal(nudgeSprintMinutes(32, 1), 35);
  assert.equal(nudgeSprintMinutes(32, -1), 30);
  assert.equal(nudgeSprintMinutes(5, -1), 1, 'nie unter eine Minute');
  assert.equal(nudgeSprintMinutes(1, 1), 5);
  assert.equal(nudgeSprintMinutes(SPRINT_MAX_MINUTES, 1), SPRINT_MAX_MINUTES);
  assert.equal(clampSprintMinutes('abc'), SPRINT_DEFAULT_MINUTES);
  assert.equal(clampSprintMinutes(0), 1);
  assert.equal(clampSprintMinutes(24.6), 25);
});

test('Timer-Rad: Drehen über 12 Uhr nimmt den kurzen Weg', () => {
  const d = dialAngleDelta(Math.PI * 0.95, -Math.PI * 0.95);
  assert.ok(Math.abs(d - Math.PI * 0.1) < 1e-9, 'im Uhrzeigersinn über 6 Uhr: +0,1π, nicht −1,9π');
  const back = dialAngleDelta(0.1, -0.1);
  assert.ok(Math.abs(back + 0.2) < 1e-9);
});

test('Timer-Rad: Bogen und Zeiger, ab einer Stunde voller Ring', () => {
  assert.deepEqual(sprintDialGeometry(15), { frac: 0.25, full: false, angle: Math.PI / 2 });
  const g = sprintDialGeometry(90);
  assert.equal(g.full, true);
  assert.equal(g.frac, 0.5);
  assert.equal(sprintDialGeometry(60).frac, 0);
  assert.equal(sprintDialGeometry(60).full, true);
});
