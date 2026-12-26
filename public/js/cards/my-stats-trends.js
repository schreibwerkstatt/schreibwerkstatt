// Pure Compute-Funktionen fuer die neueren „Meine Statistik"-Kacheln
// (Vorperioden-Vergleich, Session-Kennzahlen, Gesamt-Prognose, Wortschatz-Trend).
// Bewusst frei von Alpine/DOM → unit-testbar (tests/unit/my-stats-compute.test.mjs).
// Eigenes Modul neben der Compute-Facade (my-stats-compute.js + Subfolder).

import { localIsoDate, localIsoDaysAgo } from '../utils.js';
import { computeVolumeDelta, isoAddDays, isoDaysBetween, commonBookIds, TREND_REF_DAYS,
         latestSnapshotPerBook, snapshotPerBookOnOrBefore } from './my-stats-compute.js';

// Schreib-Sekunden einer writing/lektorat-Reihe im Fenster [from, to] (inklusive).
function sumSecondsInWindow(rows, fromIso, toIso) {
  let s = 0;
  for (const r of (rows || [])) {
    const d = r.date;
    if (!d) continue;
    if (fromIso && d < fromIso) continue;
    if (toIso && d > toIso) continue;
    s += Number(r.seconds) || 0;
  }
  return s;
}

// Delta-Objekt zwischen aktuellem und Vorperioden-Wert. pct = null, wenn keine
// Vergleichsbasis existiert (prev <= 0) — dann ist eine Prozentangabe sinnlos.
function mkDelta(cur, prev) {
  const c = Number(cur) || 0, p = Number(prev) || 0;
  const delta = c - p;
  return {
    cur: c,
    prev: p,
    delta,
    pct: p > 0 ? Math.round((delta / p) * 100) : null,
    dir: delta > 0 ? 1 : delta < 0 ? -1 : 0,
  };
}

// Vergleich des aktiven Zeitraums mit der unmittelbar davorliegenden, gleich
// langen Periode. `historyRows` (book_stats_history) liefert den Zeichen-Zuwachs
// (Delta der kumulierten Snapshots), `writingRows` die Schreibsekunden. from/to
// sind ISO-Tagesdaten (inklusive); beide muessen gesetzt sein. `opts` geht an
// computeVolumeDelta (Live-Stand + Anlagedaten) — dieselbe Basis-Regel wie die
// Zeitraum-Kachel, sonst widersprechen sich Zahl und Vergleich.
export function computePeriodComparison(historyRows, writingRows, fromIso, toIso, opts = {}) {
  if (!fromIso || !toIso) return { available: false };
  const len = isoDaysBetween(fromIso, toIso) + 1; // inklusive Tage
  if (len < 1) return { available: false };
  const prevTo = isoAddDays(fromIso, -1);
  const prevFrom = isoAddDays(prevTo, -(len - 1));

  const curVol = computeVolumeDelta(historyRows, fromIso, toIso, opts);
  const prevVol = computeVolumeDelta(historyRows, prevFrom, prevTo, opts);
  const curSec = sumSecondsInWindow(writingRows, fromIso, toIso);
  const prevSec = sumSecondsInWindow(writingRows, prevFrom, prevTo);

  return {
    available: true,
    days: len,
    prevFrom,
    prevTo,
    chars: mkDelta(curVol.chars, prevVol.chars),
    approximated: curVol.approximated || prevVol.approximated,
    writingSeconds: mkDelta(curSec, prevSec),
  };
}

// Pause, bis zu der zwei Sessions als eine Sitzung gelten — dieselbe Grenze wie
// beim Speichern je Buch (db/time-tracking.js SESSION_GAP_SECONDS).
export const SESSION_MERGE_GAP_SECONDS = 900;

// Sitzungen ueber alle Buecher: writing_session ist je Buch gefuehrt, ein
// Buchwechsel beginnt dort eine neue Zeile. Zeilen, deren Start hoechstens
// SESSION_MERGE_GAP_SECONDS nach dem Ende der laufenden Sitzung liegt (oder in
// sie hineinfaellt), werden zu einer zusammengefasst. Zeilen ohne Zeitstempel
// bleiben einzeln. `date` = Tag des ersten Starts.
export function mergeSessionsAcrossBooks(sessionRows) {
  const rows = (sessionRows || []).filter(r => (Number(r.seconds) || 0) > 0);
  const timed = rows.filter(r => r.started_at && r.ended_at)
    .sort((a, b) => (a.started_at < b.started_at ? -1 : a.started_at > b.started_at ? 1 : 0));
  const out = rows.filter(r => !(r.started_at && r.ended_at)).map(r => ({ date: r.date, seconds: Number(r.seconds) || 0 }));
  let cur = null;
  for (const r of timed) {
    const start = Date.parse(r.started_at), end = Date.parse(r.ended_at);
    if (cur && start - cur.endMs <= SESSION_MERGE_GAP_SECONDS * 1000) {
      cur.seconds += Number(r.seconds) || 0;
      cur.endMs = Math.max(cur.endMs, end);
      continue;
    }
    cur = { date: r.date, seconds: Number(r.seconds) || 0, endMs: end };
    out.push(cur);
  }
  return out.map(({ date, seconds }) => ({ date, seconds }));
}

// Session-Kennzahlen aus der writing_session-Reihe (Rows { book_id, date, seconds,
// started_at, ended_at }), zuerst ueber Buecher zu Sitzungen zusammengefasst.
// count = Anzahl Sitzungen, medianSeconds = typische Laenge (robust gegen wenige
// lange Sitzungen), avgSeconds = Durchschnitt, longestSeconds/-Date = laengste,
// activeDays = Tage mit >= 1 Sitzung, perActiveDay = Sitzungen je aktivem Tag.
export function computeSessionStats(sessionRows) {
  const rows = mergeSessionsAcrossBooks(sessionRows);
  if (!rows.length) return { hasData: false };
  let total = 0, longest = 0, longestDate = null;
  const days = new Set();
  for (const r of rows) {
    const s = Number(r.seconds) || 0;
    total += s;
    if (s > longest) { longest = s; longestDate = r.date || null; }
    if (r.date) days.add(r.date);
  }
  const count = rows.length;
  const sorted = rows.map(r => Number(r.seconds) || 0).sort((a, b) => a - b);
  const mid = Math.floor(count / 2);
  const median = count % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return {
    hasData: true,
    count,
    totalSeconds: total,
    medianSeconds: Math.round(median),
    avgSeconds: Math.round(total / count),
    longestSeconds: longest,
    longestDate,
    activeDays: days.size,
    perActiveDay: days.size > 0 ? Math.round((count / days.size) * 10) / 10 : 0,
  };
}

// Gesamt-Prognose ueber alle Buecher mit gesetztem, noch offenem Gesamtziel.
// `bookGoals` ist die computeBookGoals-Ausgabe (enthaelt remainingChars +
// recentDailyChars je Buch). Summiert den offenen Rest-Umfang und das aktuelle
// Tages-Tempo → ein prognostiziertes Fertigstellungsdatum ueber alle Ziele.
const OVERALL_FORECAST_MAX_DAYS = 5000;

export function computeOverallForecast(bookGoals, todayLocal = new Date()) {
  // Als fertig markierte Buecher wachsen nicht mehr — ihr Rest wuerde die
  // Prognose nur nach hinten ziehen.
  const active = (bookGoals || []).filter(r => r.hasGoal && !r.reached && !r.isFinished && (r.remainingChars || 0) > 0);
  if (!active.length) return { hasData: false };
  let remaining = 0, daily = 0;
  const dailyByWindow = new Map();
  for (const r of active) {
    remaining += Number(r.remainingChars) || 0;
    daily += Number(r.recentDailyChars) || 0;
    for (const [w, v] of Object.entries(r.paceByWindow || {})) dailyByWindow.set(w, (dailyByWindow.get(w) || 0) + (Number(v) || 0));
  }
  if (daily <= 0) {
    return { hasData: true, booksOpen: active.length, remainingChars: remaining, dailyChars: 0, forecastDate: null, stalled: true, range: null };
  }
  const today = localIsoDate(todayLocal);
  const daysFor = (d) => {
    if (!(d > 0)) return null;
    const n = Math.ceil(remaining / d);
    return n <= OVERALL_FORECAST_MAX_DAYS ? n : null;
  };
  const days = daysFor(daily);
  const forecastDate = days != null ? isoAddDays(today, days) : null;
  // Spanne aus den Tempi der anderen Fenster (7/30/90 Tage), nur wenn sie streut.
  const all = [...dailyByWindow.values()].map(daysFor).filter(n => n != null);
  const lo = Math.min(...all), hi = Math.max(...all);
  const range = (forecastDate && all.length > 1 && hi > lo) ? { from: isoAddDays(today, lo), to: isoAddDays(today, hi) } : null;
  return {
    hasData: true,
    booksOpen: active.length,
    remainingChars: remaining,
    dailyChars: daily,
    forecastDays: days,
    forecastDate,
    stalled: !forecastDate,
    range,
  };
}

// Wortformen-Trend: Summe der unique_words ueber das letzte Snapshot je Buch,
// verglichen mit dem Stand vor TREND_REF_DAYS Tagen (`refIso`) — der Trend nur
// ueber die Buecher, die zu beiden Zeitpunkten existierten (ein neues Buch
// liesse die Summe sonst springen). total = aktuelle Summe der Wortformen, je
// Buch gezaehlt und addiert (dasselbe Wort in zwei Buechern zaehlt zweimal).
// Misst ueberwiegend Buchlaenge, darum im UI nicht „Wortschatz"
// (docs/wortschatz.md); die laengenrobusten Masse stehen im Autorenprofil und
// in der Buchstatistik.
export function computeVocabTrend(historyRows, todayLocal = new Date()) {
  const latest = latestSnapshotPerBook(historyRows);
  const refIso = localIsoDaysAgo(TREND_REF_DAYS, new Date(todayLocal));
  const past = snapshotPerBookOnOrBefore(historyRows, refIso);
  // Nur Buecher mit Messwert an BEIDEN Stichtagen: NULL (noch nicht gescannt) ist keine 0.
  const measured = (m) => new Map([...m].filter(([, r]) => r.unique_words != null));
  const common = commonBookIds(measured(latest), measured(past));
  const sumVocab = (map, onlyIds = null) => {
    let s = 0;
    for (const [id, r] of map) if (!onlyIds || onlyIds.has(id)) s += Number(r.unique_words) || 0;
    return s;
  };
  const total = sumVocab(latest);
  if (total <= 0) return { hasData: false };
  const now = sumVocab(latest, common);
  const before = sumVocab(past, common);
  let trend = 0;
  if (before > 0) {
    const d = now - before;
    const eps = before * 0.01; // 1 % Rauschband
    trend = d > eps ? 1 : d < -eps ? -1 : 0;
  }
  return { hasData: true, total, trend, refIso, trendBooks: common.size };
}
