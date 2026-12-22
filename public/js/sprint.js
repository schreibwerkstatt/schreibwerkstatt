// Schreibsprint: reine Rechnung (Fortschritt, Bilanz, Statistik). Konsumenten:
//   - Header-Sprint (cards/header-sprint.js): laufender Sprint + Bilanz
//   - Meine Statistik (cards/my-stats-trends-methods.js): Kachel «Sprints»
// Zeichen: Startwert ist die Live-Summe des Buchs (utils/format.js#
// completeLiveBookStats); gezählt wird danach nur, was die eigenen Saves im
// Sprint-Buch ändern (`ownChars`, aus book/tree/stats.js#_syncPageStatsAfterSave)
// — Text von Mitautoren oder anderen Geräten zählt nicht. Netto: Löschen im
// Text zählt als Minus, das Ziel misst daran. Doku: docs/my-stats.md#sprints.

export const SPRINT_MIN_SECONDS = 60;
export const SPRINT_DEFAULT_MINUTES = 30;
export const SPRINT_CHAR_PRESETS = [500, 1000, 2000];     // Zeichen
export const SPRINT_MAX_MINUTES = 240;
export const SPRINT_MAX_GOAL_CHARS = 1000000;
// Timer-Rad (Zeitziel): eine volle Umdrehung = 60 Minuten, Ziehen rastet auf
// ganze Minuten, Mausrad/±-Knöpfe springen auf das nächste Vielfache von 5.
export const SPRINT_DIAL_MINUTES_PER_TURN = 60;
export const SPRINT_DIAL_STEP = 5;

/** Minuten auf den gültigen Bereich 1…SPRINT_MAX_MINUTES (ganzzahlig). */
export function clampSprintMinutes(m) {
  const n = Math.round(Number(m));
  if (!Number.isFinite(n)) return SPRINT_DEFAULT_MINUTES;
  return Math.min(SPRINT_MAX_MINUTES, Math.max(1, n));
}

/** Ein Rast-Schritt hoch (dir > 0) oder runter: 32 → 35 bzw. 30, 1 → 5. */
export function nudgeSprintMinutes(m, dir) {
  const cur = clampSprintMinutes(m);
  const st = SPRINT_DIAL_STEP;
  const next = dir > 0 ? Math.floor(cur / st) * st + st : Math.ceil(cur / st) * st - st;
  return clampSprintMinutes(next);
}

/** Winkeländerung (Radiant) zwischen zwei Zeigerpositionen, kürzester Weg
 *  (-π, π] — so springt das Rad über 12 Uhr nicht um eine ganze Stunde. */
export function dialAngleDelta(from, to) {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Bogenanteil (0…1) und Zeigerwinkel (Radiant, 0 = 12 Uhr, im Uhrzeigersinn)
 *  des Rads für eine Minutenzahl; ab einer vollen Stunde ist der Ring voll. */
export function sprintDialGeometry(m) {
  const n = clampSprintMinutes(m);
  const rest = n % SPRINT_DIAL_MINUTES_PER_TURN;
  const turns = Math.floor(n / SPRINT_DIAL_MINUTES_PER_TURN);
  const frac = rest / SPRINT_DIAL_MINUTES_PER_TURN;
  return { frac, full: turns >= 1, angle: frac * 2 * Math.PI };
}

// Längster speicherbarer Sprint; deckt sich mit routes/usersettings/sprints.js#MAX_SECONDS.
export const SPRINT_MAX_SECONDS = 12 * 3600;

/** localStorage-Wert → laufender Sprint oder null. Die Buch-ID ist ein String
 *  wie nav.selectedBookId (Zahl aus Altständen wird normalisiert). */
export function parseStoredSprint(raw) {
  if (!raw) return null;
  let s;
  try { s = JSON.parse(raw); } catch { return null; }
  if (!s || typeof s !== 'object') return null;
  const bookId = s.bookId == null ? '' : String(s.bookId);
  if (!/^\d+$/.test(bookId) || !Number.isFinite(Date.parse(s.startedAt)) || !Number.isFinite(s.charsStart)) return null;
  return { ...s, bookId, ownChars: Number.isFinite(s.ownChars) ? s.ownChars : 0 };
}

/** Ende eines Sprints in ms: jetzt, aber nie nach der geplanten Zeit (Tab zu,
 *  Hintergrund-Tab gedrosselt) und nie nach der Obergrenze. */
export function sprintEndMs(sprint, nowMs = Date.now()) {
  const startMs = Date.parse(sprint.startedAt);
  const limit = sprint.plannedSeconds || SPRINT_MAX_SECONDS;
  return Math.max(startMs, Math.min(nowMs, startMs + limit * 1000));
}

/** Eigener Save im Buch `bookId` mit Zeichen-Delta → neuer laufender Sprint,
 *  oder null, wenn er den Sprint nicht betrifft. */
export function addSprintChars(running, bookId, delta) {
  if (!running || !delta || !Number.isFinite(delta)) return null;
  if (String(bookId) !== String(running.bookId)) return null;
  return {
    ...running,
    ownChars: (Number(running.ownChars) || 0) + delta,
    // Summe aller lokal gutgeschriebenen Deltas: die Server-Abfrage rechnet
    // dagegen, was seit ihrem Absenden lokal dazukam (header-sprint.js#_pollProgress).
    localTotal: (Number(running.localTotal) || 0) + delta,
  };
}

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
  const overMax = elapsed >= SPRINT_MAX_SECONDS;
  return {
    elapsed,
    remaining,
    chars,
    pct: charsPct ?? timePct ?? 0,
    timeUp,
    goalReached,
    done: timeUp || overMax || (planned == null && goalReached),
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
