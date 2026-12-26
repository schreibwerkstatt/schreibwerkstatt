// Pro-Buch-Ziele + Fertigstellungs-Prognose. Facade: cards/my-stats-compute.js.
// Regeln: docs/my-stats.md „Bücher & Ziele / Prognose".

import { localIsoDate, localIsoDaysAgo, resolveDailyGoal, CHARS_PER_NORMSEITE } from '../../utils.js';
import { isoAddDays, isoDaysBetween, latestSnapshotPerBook, earliestSnapshotPerBook,
         snapshotPerBookOnOrBefore } from './series.js';
import { valuesOfSnap } from './volume.js';

// Fenster (Tage) fuer die Tempo-Schaetzung der Fertigstellungs-Prognose: juengster
// Snapshot je Buch minus Snapshot ~30 Tage zuvor → Zeichen-Zuwachs pro Kalendertag.
export const FORECAST_PACE_DAYS = 30;
// Spanne der Prognose: dasselbe Tempo ueber ein kurzes und ein langes Fenster.
// Die Hauptprognose bleibt bei FORECAST_PACE_DAYS.
export const FORECAST_RANGE_DAYS = [7, 30, 90];
// Prognose nur ausweisen, wenn sie nicht ins Absurde laeuft (~14 Jahre).
const FORECAST_MAX_DAYS = 5000;

/**
 * Pro-Buch-Ziel-Uebersicht: „auf welchem Buch wie viel geschrieben + Ziel erreicht?".
 * `booksDetail` (aus /me/profile-stats): pro eigenem Buch der live geschriebene
 * Umfang (chars/words/pages) + die Ziel-Felder aus book_settings
 * (goal_target_chars = Gesamtziel, goal_deadline = Frist, daily_goal_chars =
 * Tagesziel) + `is_finished`. `historyRows` (book_stats_history) liefert die
 * Vortags-Snapshots fuer den Tagesziel-Fortschritt (heute geschrieben = Live-
 * Stand minus letzter Snapshot strikt vor heute, auf >= 0 geklemmt — gleiche
 * Regel wie der Heute-Ring der Buch-Uebersicht) und das Tempo der Prognose.
 * Es zaehlt nur, was Inhalt ODER ein gesetztes Gesamtziel hat. Status:
 *   'reached' | 'finished' (als fertig markiert) | 'overdue' | 'due' (Frist laeuft) | 'open' (ohne Frist) | 'none'
 * Namen werden im Card via _bookName aufgeloest (Content-Store-Regel).
 */
export function computeBookGoals(booksDetail, historyRows = [], todayLocal = new Date()) {
  const isoToday = localIsoDate(new Date(todayLocal));
  // Basis-Snapshot je Buch = letzter Snapshot strikt vor heute.
  const yesterdayIso = localIsoDaysAgo(1, new Date(todayLocal));
  const baseSnap = snapshotPerBookOnOrBefore(historyRows, yesterdayIso);

  // Tempo-Basis (ohne Importe): juengster Snapshot gegen den letzten on-or-before (heute −
  // FORECAST_PACE_DAYS). Ein juengeres Buch hat keinen so alten Snapshot —
  // dann zaehlt sein aeltester (kuerzeres Fenster, `paceDays` sagt wie lang).
  const paceLatest = latestSnapshotPerBook(historyRows);
  const paceEarliest = earliestSnapshotPerBook(historyRows);
  const pacePastBy = new Map(FORECAST_RANGE_DAYS.map(d =>
    [d, snapshotPerBookOnOrBefore(historyRows, localIsoDaysAgo(d, new Date(todayLocal)))]));
  // Zeichen-Zuwachs ohne Importe pro Kalendertag zwischen juengstem Snapshot
  // und dem Snapshot von vor `days` Tagen (juengeres Buch: sein aeltester).
  const paceOf = (bookId, days) => {
    const latestSnap = paceLatest.get(bookId);
    const pastSnap = pacePastBy.get(days).get(bookId) || paceEarliest.get(bookId);
    if (!latestSnap || !pastSnap || latestSnap.recorded_at <= pastSnap.recorded_at) return { daily: 0, days: null };
    const span = Math.max(1, isoDaysBetween(pastSnap.recorded_at, latestSnap.recorded_at));
    // Ohne Import-Zuwachs (valuesOfSnap): ein Import ist kein Schreibtempo.
    return { daily: Math.max(0, (valuesOfSnap(latestSnap).chars - valuesOfSnap(pastSnap).chars) / span), days: span };
  };

  const rows = (booksDetail || []).map((b) => {
    const chars = Number(b.chars) || 0;
    const goal = Number(b.goal_target_chars) || 0;
    const hasGoal = goal > 0;
    const deadline = b.goal_deadline || null;
    const reached = hasGoal && chars >= goal;
    const daysRemaining = deadline ? isoDaysBetween(isoToday, deadline) : null;

    let status;
    if (!hasGoal) status = 'none';
    else if (reached) status = 'reached';
    else if (b.is_finished) status = 'finished'; // abgeschlossen: keine Frist mehr
    else if (deadline && daysRemaining < 0) status = 'overdue';
    else if (deadline) status = 'due';
    else status = 'open';

    // Tagesziel: heute geschriebene Zeichen vs. daily_goal_chars. Ohne
    // Vortags-Snapshot kein verlaesslicher Tagesstand → 0 (analog today-ring.js).
    // NULL = Default (eine Normseite), 0 = bewusst keins — wie Header und Übersicht.
    const dailyGoal = resolveDailyGoal(b.daily_goal_chars);
    const hasDailyGoal = dailyGoal > 0;
    // Importe zaehlen nicht: Live-Stand minus Zaehler des juengsten Snapshots
    // gegen den Vortag ohne seinen Zaehler. Ein heute angelegtes Buch ohne
    // Vortag zaehlt gegen 0 — wie der Umfang im Zeitraum.
    const isFinished = !!b.is_finished;
    const latestSnap = paceLatest.get(b.book_id);
    const base = baseSnap.get(b.book_id);
    const createdToday = !base && String(b.created_at || '').slice(0, 10) === isoToday;
    const prevWritten = base ? valuesOfSnap(base).chars : (createdToday ? 0 : null);
    const liveWritten = chars - (Number(latestSnap?.imported_chars) || 0);
    const charsToday = prevWritten == null ? 0 : Math.max(0, liveWritten - prevWritten);
    // Naeherung: der Vergleichsstand ist nicht von gestern (ausgefallener
    // Nacht-Sync → «Heute» enthaelt mehrere Tage) oder fehlt ganz (nicht messbar).
    const todaySince = base ? base.recorded_at : null;
    const todayApprox = !createdToday && (!base || base.recorded_at < yesterdayIso);

    // ── Fertigstellungs-Prognose ─────────────────────────────────────────────
    // Ein als fertig markiertes Buch bekommt keine — es waechst nicht mehr.
    const { daily: recentDailyChars, days: paceDays } = paceOf(b.book_id, FORECAST_PACE_DAYS);
    const remainingChars = hasGoal ? Math.max(0, goal - chars) : 0;
    const open = hasGoal && !reached && !isFinished;
    const forecastFor = (daily) => {
      if (!(daily > 0)) return null;
      const days = Math.ceil(remainingChars / daily);
      return days <= FORECAST_MAX_DAYS ? days : null;
    };
    let forecastDate = null, forecastStalled = false, forecastDays = null, onTrack = null;
    let forecastRange = null;
    if (open) {
      forecastDays = forecastFor(recentDailyChars);
      if (forecastDays != null) {
        forecastDate = isoAddDays(isoToday, forecastDays);
        if (deadline) onTrack = forecastDate <= deadline;
        // Spanne aus den Tempi der anderen Fenster; nur, wenn sie wirklich streut.
        const all = FORECAST_RANGE_DAYS.map(d => forecastFor(paceOf(b.book_id, d).daily)).filter(d => d != null);
        const lo = Math.min(...all), hi = Math.max(...all);
        if (all.length > 1 && hi > lo) forecastRange = { from: isoAddDays(isoToday, lo), to: isoAddDays(isoToday, hi) };
      } else {
        forecastStalled = true;
      }
    }
    // Bei laufender Frist: noetiges Tempo, um sie noch zu halten (>= 1 Tag).
    const requiredPerDay = (open && deadline && daysRemaining != null && daysRemaining >= 0)
      ? Math.ceil(remainingChars / Math.max(1, daysRemaining))
      : null;
    // Tempo je Fenster fuer die Gesamt-Prognose (computeOverallForecast).
    const paceByWindow = open
      ? Object.fromEntries(FORECAST_RANGE_DAYS.map(d => [d, Math.round(paceOf(b.book_id, d).daily)]))
      : null;

    return {
      book_id: b.book_id,
      isFinished,
      category: b.category || null,
      chars,
      words: Number(b.words) || 0,
      pages: Number(b.pages) || 0,
      normpages: Math.round(chars / CHARS_PER_NORMSEITE),
      goal: hasGoal ? goal : null,
      goalNormpages: hasGoal ? Math.round(goal / CHARS_PER_NORMSEITE) : null,
      hasGoal,
      reached,
      remainingChars: hasGoal ? remainingChars : null,
      // Fortschritt fuer den Balken auf 100 gedeckelt; pctRaw fuer die Zahl.
      pct: hasGoal ? Math.min(100, Math.round((chars / goal) * 100)) : null,
      pctRaw: hasGoal ? Math.round((chars / goal) * 100) : null,
      deadline,
      daysRemaining,
      status,
      // Fertigstellungs-Prognose.
      recentDailyChars: Math.round(recentDailyChars),
      paceDays,
      forecastDate,
      forecastDays,
      forecastStalled,
      forecastRange,
      paceByWindow,
      requiredPerDay,
      onTrack,
      // Tagesziel-Block.
      charsToday,
      todayApprox,
      todaySince,
      dailyGoalChars: hasDailyGoal ? dailyGoal : null,
      hasDailyGoal,
      dailyReached: hasDailyGoal && charsToday >= dailyGoal,
      dailyPct: hasDailyGoal ? Math.min(100, Math.round((charsToday / dailyGoal) * 100)) : null,
    };
  }).filter(r => r.chars > 0 || r.hasGoal);

  // Default: Buecher mit Ziel zuerst (nach Fortschritt absteigend), dann der
  // Rest nach Umfang. sortableTable kann im UI umsortieren.
  rows.sort((a, b) => {
    if (a.hasGoal !== b.hasGoal) return a.hasGoal ? -1 : 1;
    if (a.hasGoal) return (b.pctRaw || 0) - (a.pctRaw || 0);
    return b.chars - a.chars;
  });
  return rows;
}
