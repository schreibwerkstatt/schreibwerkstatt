// Pro-Buch-Ziele + Fertigstellungs-Prognose. Facade: cards/my-stats-compute.js.
// Regeln: docs/my-stats.md „Bücher & Ziele / Prognose".

import { localIsoDate, localIsoDaysAgo, resolveDailyGoal, progressPct, CHARS_PER_NORMSEITE } from '../../utils.js';
import { PACE_WINDOW_DAYS, writtenPace, forecastFinish, forecastRange } from '../../writing-pace.js';
import { isoDaysBetween, latestSnapshotPerBook, snapshotPerBookOnOrBefore } from './series.js';
import { valuesOfSnap } from './volume.js';

// Spanne der Prognose: dasselbe Tempo ueber ein kurzes und ein langes Fenster.
// Die Hauptprognose bleibt bei PACE_WINDOW_DAYS (writing-pace.js).
export const FORECAST_RANGE_DAYS = [7, 30, 90];

// Snapshots je Buch, aufsteigend nach Tag.
function historyByBook(historyRows) {
  const by = new Map();
  for (const r of historyRows || []) {
    if (!r?.recorded_at) continue;
    if (!by.has(r.book_id)) by.set(r.book_id, []);
    by.get(r.book_id).push(r);
  }
  for (const list of by.values()) list.sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : 0));
  return by;
}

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

  const latestSnaps = latestSnapshotPerBook(historyRows);
  const byBook = historyByBook(historyRows);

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
    const latestSnap = latestSnaps.get(b.book_id);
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
    // Tempo und Prognose: geteilter Kern mit der Buch-Uebersicht (writing-pace.js).
    const paceOf = (days) => writtenPace(byBook.get(b.book_id), { todayIso: isoToday, liveChars: chars, days });
    const main = paceOf(PACE_WINDOW_DAYS);
    const recentDailyChars = Math.max(0, main.pace);
    const remainingChars = hasGoal ? Math.max(0, goal - chars) : 0;
    const open = hasGoal && !reached && !isFinished;
    const f = open
      ? forecastFinish({ remaining: remainingChars, pace: main.pace, historyDays: main.historyDays, todayIso: isoToday, deadlineIso: deadline })
      : null;
    // Tempo je Fenster fuer Spanne und Gesamt-Prognose (computeOverallForecast).
    const paceByWindow = open
      ? Object.fromEntries(FORECAST_RANGE_DAYS.map(d => [d, Math.max(0, paceOf(d).pace)]))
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
      pct: hasGoal ? progressPct(chars, goal) : null,
      pctRaw: hasGoal ? (reached ? Math.round((chars / goal) * 100) : progressPct(chars, goal)) : null,
      deadline,
      daysRemaining,
      status,
      // Fertigstellungs-Prognose.
      recentDailyChars,
      paceDays: main.historyDays || null,
      forecastDate: f?.date ?? null,
      forecastDays: f?.days ?? null,
      // Kein (nennenswertes) Tempo vs. zu wenig Verlauf fuer ein Urteil.
      forecastStalled: f?.state === 'stalled' || f?.state === 'slow',
      forecastShort: f?.state === 'short',
      forecastRange: f?.date ? forecastRange(remainingChars, Object.values(paceByWindow), isoToday) : null,
      paceByWindow,
      requiredPerDay: f?.requiredPerDay ?? null,
      onTrack: f?.onTrack ?? null,
      // Tagesziel-Block.
      charsToday,
      todayApprox,
      todaySince,
      dailyGoalChars: hasDailyGoal ? dailyGoal : null,
      hasDailyGoal,
      dailyReached: hasDailyGoal && charsToday >= dailyGoal,
      dailyPct: hasDailyGoal ? progressPct(charsToday, dailyGoal) : null,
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
