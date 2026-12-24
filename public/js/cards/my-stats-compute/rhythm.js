// Schreibrhythmus-Kennzahlen aus der Schreibzeit-Reihe `writing` (Rows
// { book_id, date, seconds }, ggf. mehrere Buecher pro Tag). Facade:
// cards/my-stats-compute.js. Definitionen: docs/my-stats.md „Schreibrhythmus".

import { localIsoDate } from '../../utils.js';
import { buildStreakGrid, STREAK_WEEKS } from '../../streak-grid.js';
import { isoAddDays, isoDaysBetween, isoWeekdayMon, secondsByDate } from './series.js';

/**
 * Serien-Kennzahlen ueber ALLE Tage einer Tageswert-Map (nicht nur ueber das
 * 52-Wochen-Raster): aktive Tage, laengste Serie, aktuelle Serie. Eine Serie
 * reisst an jedem Kalendertag ohne Treffer — auch an einem, der in der Map gar
 * nicht vorkommt (die writing-Reihe kennt nur aktive Tage). Die aktuelle Serie
 * endet heute oder gestern: ein heute noch offener Tag bricht sie nicht.
 *
 * @param {Map<string, number>} valueByIso  ISO-Tag → Wert
 * @param {string} isoToday
 * @param {(v:number) => boolean} [hit]  Treffer-Regel (Default: Wert > 0)
 */
export function computeStreakStats(valueByIso, isoToday, hit = (v) => v > 0) {
  const days = [...valueByIso.entries()].filter(([, v]) => hit(Number(v) || 0)).map(([iso]) => iso).sort();
  let longest = 0, run = 0, prev = null;
  for (const iso of days) {
    run = prev && isoDaysBetween(prev, iso) === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = iso;
  }
  const isHit = (iso) => hit(Number(valueByIso.get(iso)) || 0);
  let current = 0;
  let iso = isHit(isoToday) ? isoToday : isoAddDays(isoToday, -1);
  while (isHit(iso)) { current++; iso = isoAddDays(iso, -1); }
  return { activeDays: days.length, longestStreak: longest, currentStreak: current };
}

// Streak-Heatmap (52 Wochen × 7 Tage, GitHub-Stil) + Serien-Kennzahlen.
// Raster und Einfaerbung liegen in [public/js/streak-grid.js] (geteilt mit der
// Buch-Uebersicht). Zwei Reihen, zwei Geltungsbereiche:
//   - `writingRows` fuellt das Raster: immer die letzten 52 Wochen bis heute.
//     Die Raster-eigenen Werte stehen als `grid*` daneben (Heatmap-Zusammenfassung).
//   - `statsRows` (Default: dieselbe Reihe) liefert `currentStreak`/
//     `longestStreak`/`totalActiveDays` — die Karte gibt hier das gewaehlte
//     Zeitfenster hinein, damit die Zahlen zum Tagesschnitt (computeDerived)
//     und zum Meilenstein „Schreibtage" passen.
//
// Heisst bewusst NICHT `computeWritingStreak`: today-ring.js exportiert eine
// gleichnamige Funktion mit anderer Signatur und anderer Datenquelle (Zeichen
// statt Sekunden), und beide liegen gleichzeitig im Modulgraph.
export function computeWritingTimeStreak(writingRows, todayLocal = new Date(), statsRows = writingRows) {
  const grid = computeWritingTimeGrid(writingRows, todayLocal);
  const stats = computeStreakStats(secondsByDate(statsRows), localIsoDate(new Date(todayLocal)));
  return {
    ...grid,
    currentStreak: stats.currentStreak,
    longestStreak: stats.longestStreak,
    totalActiveDays: stats.activeDays,
  };
}

// Nur das Raster (immer die letzten 52 Wochen, unabhaengig vom Zeitfenster) —
// eigene Funktion, damit die Karte es getrennt von den Fenster-Serien memoisiert
// und ein Zeitraumwechsel das Raster nicht neu baut.
export function computeWritingTimeGrid(writingRows, todayLocal = new Date()) {
  const secByDate = secondsByDate(writingRows);
  const grid = buildStreakGrid({
    valueForIso: (iso) => secByDate.get(iso) || 0,
    todayLocal,
    weeks: STREAK_WEEKS,
    decorate: (cell) => cell.future
      ? { seconds: null, minutes: null }
      : { seconds: cell.value, minutes: Math.round(cell.value / 60), active: cell.value > 0 },
  });
  return {
    weeks: grid.weeks,
    weeksCount: grid.weeksCount,
    gridActiveDays: grid.totalActiveDays,
    gridCurrentStreak: grid.currentStreak,
    gridLongestStreak: grid.longestStreak,
  };
}

// Wochentags-Muster: Ø Schreibminuten je Kalendertag des Wochentags (Mo..So).
// Nenner sind ALLE Kalendertage dieses Wochentags ab max(`fromIso`, erster
// Schreibtag) bis `toIso` bzw. heute — ein Tag ohne Schreiben zaehlt als 0 min,
// Tage vor dem ersten Schreibtag zaehlen nicht (ein Zeitraum «letztes Jahr» bei
// zwei Monaten Schreibhistorie verduennte den Schnitt sonst um den Faktor 6).
// Erster Schreibtag: `opts.firstActiveIso` (die Karte gibt ihn aus der ganzen
// Reihe, nicht nur aus dem Zeitfenster), sonst der erste aktive Tag in `writingRows`. Eine Summe verzerrte: in 30 Tagen kommt ein Wochentag 4- oder 5-mal vor.
// Heute zaehlt mit (sonst fehlte seine Schreibzeit in den Balken), anders als bei
// der Ziel-Quote, die nur abgeschlossene Tage bewertet.
// minutes = Ø je Vorkommen, totalMinutes = Summe, occurrences = Kalendertage im
// Nenner, days = aktive Tage, pct = Anteil am Maximum (Balkenhoehe).
export function computeWeekdayPattern(writingRows, fromIso = null, toIso = null, todayLocal = new Date(), opts = {}) {
  const secByDate = secondsByDate(writingRows);
  const today = localIsoDate(new Date(todayLocal));
  const sec = [0, 0, 0, 0, 0, 0, 0];   // Index 0 = Mo ... 6 = So
  const days = [0, 0, 0, 0, 0, 0, 0];
  const occ = [0, 0, 0, 0, 0, 0, 0];
  let firstActive = opts.firstActiveIso || null;
  for (const [iso, s] of secByDate) {
    if (s <= 0) continue;
    if (!opts.firstActiveIso && (!firstActive || iso < firstActive)) firstActive = iso;
    const idx = isoWeekdayMon(iso);
    sec[idx] += s;
    days[idx] += 1;
  }
  const first = fromIso && firstActive && fromIso > firstActive ? fromIso : (firstActive || null);
  const last = toIso && toIso < today ? toIso : today;
  if (first && first <= last) {
    // Volle Wochen auf einmal, den Rest tageweise (lange Historie ohne Zeitraum).
    const span = isoDaysBetween(first, last) + 1;
    const full = Math.floor(span / 7);
    for (let i = 0; i < 7; i++) occ[i] = full;
    for (let k = 0, iso = isoAddDays(first, full * 7); k < span % 7; k++, iso = isoAddDays(iso, 1)) occ[isoWeekdayMon(iso)] += 1;
  }
  const avg = sec.map((s, i) => (occ[i] > 0 ? s / 60 / occ[i] : 0));
  const max = Math.max(1, ...avg.map(Math.round));
  return avg.map((m, i) => ({
    dow: i,
    minutes: Math.round(m),
    totalMinutes: Math.round(sec[i] / 60),
    occurrences: occ[i],
    days: days[i],
    pct: Math.round((Math.round(m) / max) * 100),
  }));
}

// Tagesziel-Trefferquote je Wochentag (Mo..So): an wie vielen dieser Wochentage
// im Zeitraum das Tagesziel erreicht wurde. Nenner sind ALLE Kalendertage des
// Wochentags ab max(`fromIso`, erster Schreibtag) bis gestern bzw. `toIso` — ein
// Tag ohne Schreiben ist ein verfehlter Tag, Tage vor dem ersten Schreibtag
// zaehlen nicht (gleiche Regel wie computeWeekdayPattern). Erster Schreibtag:
// `opts.firstActiveIso`, sonst der erste aktive Tag in `writingRows`.
// Heute zaehlt nicht mit, er ist noch nicht vorbei. Treffer: Sekunden >= Ziel,
// dieselbe Regel wie computeGoalAttainment. Ohne Ziel: null.
export function computeWeekdayGoalRate(writingRows, goalMinutes, fromIso = null, toIso = null, todayLocal = new Date(), opts = {}) {
  const goalSec = Math.max(0, Math.round(Number(goalMinutes) || 0)) * 60;
  if (goalSec <= 0) return null;
  const secByDate = secondsByDate(writingRows);
  const yesterday = isoAddDays(localIsoDate(new Date(todayLocal)), -1);
  let firstActive = opts.firstActiveIso || null;
  if (!firstActive) for (const [iso, s] of secByDate) if (s > 0 && (!firstActive || iso < firstActive)) firstActive = iso;
  const first = fromIso && firstActive && fromIso > firstActive ? fromIso : (firstActive || null);
  const last = toIso && toIso < yesterday ? toIso : yesterday;
  const days = [0, 0, 0, 0, 0, 0, 0], hits = [0, 0, 0, 0, 0, 0, 0];
  if (first && first <= last) {
    for (let iso = first; iso <= last; iso = isoAddDays(iso, 1)) {
      const i = isoWeekdayMon(iso);
      days[i] += 1;
      if ((secByDate.get(iso) || 0) >= goalSec) hits[i] += 1;
    }
  }
  return days.map((n, i) => ({ dow: i, days: n, hits: hits[i], pct: n > 0 ? Math.round((hits[i] / n) * 100) : null }));
}

// Abgeleitete Kennzahlen: Tagesschnitt, bester Tag, Schreibtempo. `activeDays`
// zaehlt dieselben Tage wie computeStreakStats (Sekunden > 0).
export function computeDerived(data, writingRows) {
  const secByDate = secondsByDate(writingRows);
  let activeDays = 0, bestSec = 0, bestDate = null, totalSec = 0;
  for (const [iso, s] of secByDate) {
    if (s <= 0) continue;
    activeDays += 1;
    totalSec += s;
    if (s > bestSec) { bestSec = s; bestDate = iso; }
  }
  const writingSeconds = Number(data?.writing_seconds) || 0;
  const chars = Number(data?.chars) || 0;
  return {
    activeDays,
    dailyAvgMin: activeDays > 0 ? Math.round((totalSec / 60) / activeDays) : 0,
    bestDayMin:  Math.round(bestSec / 60),
    bestDayDate: bestDate,
    // Schreibtempo: Zeichen pro Stunde reiner Schreibzeit (gesamt, nicht pro Tag).
    paceCharsPerHour: writingSeconds > 0 ? Math.round(chars / (writingSeconds / 3600)) : 0,
  };
}

// Meilenstein-Stufen pro Kategorie. Achieved = hoechste erreichte Stufe je
// Kategorie (ein Badge). Next = die naechste unerreichte Stufe insgesamt mit
// kleinstem relativem Abstand (Fortschrittsbalken).
const MILESTONE_TIERS = {
  chars:      [50000, 100000, 250000, 500000, 1000000],
  words:      [10000, 25000, 50000, 100000, 250000],
  activeDays: [10, 30, 100, 365],
  books:      [1, 3, 5, 10],
};

// `books` zaehlt nur Buecher mit Inhalt (books_detail.chars > 0): ein leer
// angelegtes Buch ist kein „1 Buch"-Meilenstein. Ohne books_detail faellt die
// Zaehlung auf `data.books` zurueck.
export function computeMilestones(data, derived) {
  const detail = Array.isArray(data?.books_detail) ? data.books_detail : null;
  const values = {
    chars:      Number(data?.chars) || 0,
    words:      Number(data?.words) || 0,
    activeDays: Number(derived?.activeDays) || 0,
    books:      detail ? detail.filter(b => (Number(b.chars) || 0) > 0).length : (Number(data?.books) || 0),
  };
  const achieved = [];
  let next = null; // { category, target, value, progress }
  for (const [cat, tiers] of Object.entries(MILESTONE_TIERS)) {
    const v = values[cat];
    let top = null, upcoming = null;
    for (const t of tiers) {
      if (v >= t) top = t;
      else { upcoming = t; break; }
    }
    if (top != null) achieved.push({ category: cat, target: top });
    if (upcoming != null) {
      const progress = Math.min(100, Math.round((v / upcoming) * 100));
      if (!next || progress > next.progress) next = { category: cat, target: upcoming, value: v, progress };
    }
  }
  return { achieved, next };
}

// Schreibzeit je Buch (absteigend) fuer das „wo deine Zeit hinfloss"-Ranking.
// pct relativ zum Spitzenbuch. Namen werden im Card via _bookName aufgeloest.
export function computePerBookTime(writingRows) {
  const secByBook = new Map();
  for (const r of (writingRows || [])) {
    secByBook.set(r.book_id, (secByBook.get(r.book_id) || 0) + (Number(r.seconds) || 0));
  }
  const rows = [...secByBook.entries()]
    .map(([book_id, seconds]) => ({ book_id, seconds, minutes: Math.round(seconds / 60) }))
    .filter(r => r.seconds > 0)
    .sort((a, b) => b.seconds - a.seconds);
  const max = rows.length ? rows[0].seconds : 1;
  return rows.map(r => ({ ...r, pct: Math.round((r.seconds / max) * 100) }));
}

// Tageszeit-Muster: Schreibminuten je Stunde (0..23) aus dem lebenslangen
// writing_hour-Histogramm. Liefert immer 24 Buckets (auch leere) plus pct
// (Anteil am Maximum, fuer die Balkenhoehe). Rows: [{ hour, seconds }].
export function computeHourPattern(byHourRows) {
  const sec = new Array(24).fill(0);
  for (const r of (byHourRows || [])) {
    const h = Number(r.hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) continue;
    sec[h] += Number(r.seconds) || 0;
  }
  const minutes = sec.map(s => Math.round(s / 60));
  const max = Math.max(1, ...minutes);
  let peakHour = -1, peakMin = 0, total = 0;
  const hours = minutes.map((m, h) => {
    total += sec[h];
    if (m > peakMin) { peakMin = m; peakHour = h; }
    return { hour: h, seconds: sec[h], minutes: m, pct: Math.round((m / max) * 100) };
  });
  return { hours, peakHour: peakMin > 0 ? peakHour : null, totalSeconds: total, hasData: total > 0 };
}

// Abdeckung des Tageszeit-Musters im Zeitraum: writing_hour traegt den Tag
// erst seit Migration 415, aeltere Stunden stehen nur im Gesamtbild (`by_hour`).
// Liefert { since } (erster Tag mit Tageswert, null = noch keiner), wenn ein
// aktiver Zeitraum vor diesem Tag beginnt UND es solchen Altbestand gibt —
// sonst null (kein Hinweis noetig).
export function computeHourCoverage(byHourRows, hoursByDayRows, win) {
  if (!win?.active) return null;
  const sum = (rows) => (rows || []).reduce((s, r) => s + (Number(r.seconds) || 0), 0);
  if (sum(byHourRows) <= sum(hoursByDayRows)) return null;
  let since = null;
  for (const r of (hoursByDayRows || [])) if (r.date && (!since || r.date < since)) since = r.date;
  if (since && win.from && win.from >= since) return null;
  return { since };
}

// Tagesziel-Erreichung (Minuten/Tag). Quelle ist die Schreibzeit-Reihe; ein Tag
// gilt als erreicht, wenn seine Schreibsekunden >= Ziel·60 sind. `todaySeconds`
// ist der LIVE-Stand von heute (vom Server separat geliefert) und ueberschreibt
// den ggf. noch nicht geflushten Reihen-Wert. Serien ueber Kalendertage
// (computeStreakStats): ein Tag ohne Eintrag reisst die Serie.
export function computeGoalAttainment(writingRows, goalMinutes, todaySeconds = null, todayLocal = new Date()) {
  const goalMin = Math.max(0, Math.round(Number(goalMinutes) || 0));
  if (goalMin <= 0) return { active: false };
  const goalSec = goalMin * 60;

  const secByDate = secondsByDate(writingRows);
  const isoToday = localIsoDate(new Date(todayLocal));
  if (todaySeconds != null) secByDate.set(isoToday, Number(todaySeconds) || 0);

  const todaySec = secByDate.get(isoToday) || 0;
  const stats = computeStreakStats(secByDate, isoToday, (s) => s >= goalSec);

  return {
    active: true,
    goalMinutes: goalMin,
    todayMinutes: Math.round(todaySec / 60),
    progressPct: Math.min(100, Math.round((todaySec / goalSec) * 100)),
    reachedToday: todaySec >= goalSec,
    daysHit: stats.activeDays,
    currentStreak: stats.currentStreak,
    longestStreak: stats.longestStreak,
  };
}

// Aufwands-Aufteilung Schreiben vs. Ueberarbeiten (Sekunden → Prozent).
export function computeEffortSplit(writingSeconds, lektoratSeconds) {
  const w = Math.max(0, Number(writingSeconds) || 0);
  const l = Math.max(0, Number(lektoratSeconds) || 0);
  const total = w + l;
  return {
    writingSeconds: w,
    lektoratSeconds: l,
    hasData: total > 0,
    // Ein Anteil gerundet, der andere als Rest — sonst ergaeben zwei
    // aufgerundete Haelften 101 % und der Balken liefe ueber.
    writingPct: total > 0 ? Math.round((w / total) * 100) : 0,
    lektoratPct: total > 0 ? 100 - Math.round((w / total) * 100) : 0,
  };
}
