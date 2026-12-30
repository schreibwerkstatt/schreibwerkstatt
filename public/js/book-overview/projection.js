// Schreibziel-Deadline-Projektion (per Buch): Zielzeichenzahl + optionales
// Abgabedatum → "bei deinem Schnitt fertig am ...". Tempo und Prognose rechnet
// der geteilte Kern (../writing-pace.js), hier entsteht nur das Modell der
// Kachel. Quelle ist der book_stats_history-Verlauf (overviewStats) plus der
// Live-Zeichenstand aus tokEsts.
import { progressPct } from '../utils.js';
import { isoDaysBetween } from '../utils/iso-day.js';
import { PACE_WINDOW_DAYS, writtenPace, forecastFinish } from '../writing-pace.js';

/**
 * Deadline-Projektion fuer ein Buch.
 * @param {Array} stats   book_stats_history-Rows { recorded_at (YYYY-MM-DD), chars } aufsteigend.
 * @param {number|null} liveChars  Vollständiger Live-Stand (aus tokEsts); null = unbekannt →
 *   Fallback Snapshot. 0 ist ein bekannter Stand (leeres Buch).
 * @param {{targetChars:number, deadlineIso?:string, todayIso:string}} opts
 *   `todayIso` = heutiger Kalendertag in der App-Zeitzone.
 * @returns {object} { active, ... } — bei fehlendem Ziel { active:false }.
 */
export function computeDeadlineProjection(stats, liveChars, { targetChars, deadlineIso = null, todayIso } = {}) {
  const target = Math.round(Number(targetChars) || 0);
  if (!target || target <= 0) return { active: false };

  const { pace, historyDays, jumpsExcluded, current } = writtenPace(stats, { todayIso, liveChars });
  const remaining = Math.max(0, target - current);
  const reached = current >= target;
  const f = forecastFinish({ remaining, pace, historyDays, todayIso, deadlineIso });
  const daysUntilDeadline = deadlineIso ? isoDaysBetween(todayIso, deadlineIso) : null;

  return {
    active: true,
    targetChars: target,
    currentChars: current,
    remainingChars: remaining,
    progressPct: progressPct(current, target),
    reached,
    pace,                          // juengster Schnitt, Zeichen/Tag (kann 0/negativ)
    jumpsExcluded,                 // aus dem Schnitt genommene Struktur-Spruenge
    historyDays,                   // Tage Verlauf, auf denen der Schnitt beruht
    insufficientHistory: f.state === 'short',
    stalled: f.state === 'stalled',
    tooSlow: f.state === 'slow',
    stalledDays: Math.min(PACE_WINDOW_DAYS, historyDays),
    deadlineIso: deadlineIso || null,
    // Deadline liegt vor heute (und Ziel nicht erreicht): eigener Zustand
    // „überschritten seit …" statt Puffer-/Verzug-Prognose.
    deadlinePassed: !reached && daysUntilDeadline != null && daysUntilDeadline < 0,
    daysNeeded: f.days,
    projectedFinishIso: f.date,
    daysUntilDeadline,
    requiredPace: f.requiredPerDay,
    // Puffer = Deadline − projiziertes Fertigdatum (positiv = vor der Deadline).
    daysBuffer: deadlineIso && f.date ? isoDaysBetween(f.date, deadlineIso) : null,
    onTrack: f.onTrack,
  };
}

export const projectionMethods = {
  // Card-Wrapper: liest overviewStats + Live-tokEsts + Buch-Ziel/Deadline.
  overviewGoalProjection() {
    const stats = this.overviewStats || [];
    const target = this.overviewGoalTargetChars;
    const deadline = this.overviewGoalDeadline;
    const todayIso = this._todayIso();
    // Vor dem Memo: hängt auch daran, ob der Baum schon steht.
    const live = this._liveTotals();
    return this._memo('goalProjection', [stats, live, target, deadline, todayIso], () => {
      return computeDeadlineProjection(stats, live ? live.chars : null, { targetChars: target, deadlineIso: deadline, todayIso });
    });
  },

  // Methode (kein Getter): bookOverviewMethods wird gespreadet — ein Getter
  // wuerde beim Spread evaluiert statt durchgereicht (window noch undefiniert).
  overviewHasGoal() {
    return this.overviewGoalProjection().active;
  },

  // Projiziertes Fertigdatum / Deadline lesbar formatieren — ein Kalendertag,
  // darum über _isoDayLabel (UTC-Mittag + timeZone UTC, siehe stats.js).
  overviewGoalDateLabel(iso) {
    return iso ? this._isoDayLabel(iso) : '';
  },
};
