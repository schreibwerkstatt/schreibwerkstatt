// Schreibsprint: reine Rechnung (Fortschritt, Bilanz, Statistik). Konsumenten:
//   - Header-Sprint (cards/header-sprint.js): laufender Sprint + Bilanz
//   - Meine Statistik (cards/my-stats-trends-methods.js): Kachel «Sprints»
// Zeichen sind die Live-Summe des Buchs (utils/format.js#completeLiveBookStats),
// dieselbe Quelle wie der Heute-Ring — sie steigt mit jedem Speichern, nicht je
// Taste. Netto: Löschen zählt als Minus (wie die Tagesbilanz), das Ziel misst
// daran. Doku: docs/my-stats.md#sprints.

export const SPRINT_MIN_SECONDS = 60;
export const SPRINT_TIME_PRESETS = [15, 25, 45];          // Minuten
export const SPRINT_CHAR_PRESETS = [500, 1000, 2000];     // Zeichen
export const SPRINT_MAX_MINUTES = 240;
export const SPRINT_MAX_GOAL_CHARS = 1000000;

/** Laufender Sprint → Anzeige-Werte.
 *  sprint: { startedAt (ISO), plannedSeconds|null, goalChars|null, charsStart }
 *  liveChars: aktuelle Live-Summe des Buchs (oder null = unbekannt). */
export function sprintProgress(sprint, liveChars, nowMs = Date.now()) {
  if (!sprint) return null;
  const startMs = Date.parse(sprint.startedAt);
  const elapsed = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const planned = sprint.plannedSeconds || null;
  const remaining = planned ? Math.max(0, planned - elapsed) : null;
  const chars = Number.isFinite(liveChars) ? liveChars - sprint.charsStart : null;
  const timePct = planned ? Math.min(100, Math.round((elapsed / planned) * 100)) : null;
  const charsPct = sprint.goalChars && chars != null
    ? Math.max(0, Math.min(100, Math.round((chars / sprint.goalChars) * 100))) : null;
  const timeUp = planned != null && remaining === 0;
  const goalReached = sprint.goalChars != null && chars != null && chars >= sprint.goalChars;
  return {
    elapsed,
    remaining,
    chars,
    pct: charsPct ?? timePct ?? 0,
    timeUp,
    goalReached,
    done: timeUp || (planned == null && goalReached),
  };
}

/** Bilanz eines beendeten Sprints (aus den gespeicherten Werten). */
export function sprintResult({ seconds, plannedSeconds, goalChars, charsStart, charsEnd }) {
  const chars = charsEnd - charsStart;
  const perHour = seconds >= SPRINT_MIN_SECONDS ? Math.round((chars * 3600) / seconds) : null;
  return {
    seconds,
    chars,
    perHour,
    goalReached: goalChars != null ? chars >= goalChars : (plannedSeconds != null ? seconds >= plannedSeconds : null),
  };
}

/** Sekunden → «m:ss» bzw. «h:mm:ss». */
export function formatSprintClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Kachel «Sprints» in Meine Statistik. rows: /me/profile-stats-history `sprints`
 *  (mit `date` = App-Datum des Starts, vom Aufrufer ergänzt und gefiltert).
 *  goalRate zählt nur Sprints mit Ziel (alle haben eins, Altdaten ohne zählen nicht). */
export function computeSprintStats(rows) {
  const list = (rows || []).filter(r => Number(r.seconds) >= SPRINT_MIN_SECONDS);
  if (!list.length) return { hasData: false };
  let totalChars = 0, totalSeconds = 0, withGoal = 0, reached = 0;
  let best = null;
  const rates = [];
  for (const r of list) {
    const res = sprintResult({
      seconds: Number(r.seconds), plannedSeconds: r.planned_seconds ?? null, goalChars: r.goal_chars ?? null,
      charsStart: Number(r.chars_start) || 0, charsEnd: Number(r.chars_end) || 0,
    });
    totalChars += res.chars;
    totalSeconds += res.seconds;
    if (res.perHour != null) rates.push(res.perHour);
    if (res.goalReached != null) { withGoal++; if (res.goalReached) reached++; }
    if (!best || res.chars > best.chars) best = { chars: res.chars, perHour: res.perHour, date: r.date || null };
  }
  rates.sort((a, b) => a - b);
  const mid = Math.floor(rates.length / 2);
  const median = rates.length ? (rates.length % 2 ? rates[mid] : Math.round((rates[mid - 1] + rates[mid]) / 2)) : null;
  return {
    hasData: true,
    count: list.length,
    totalChars,
    totalSeconds,
    medianPerHour: median,
    goalRatePct: withGoal ? Math.round((reached / withGoal) * 100) : null,
    best,
  };
}
