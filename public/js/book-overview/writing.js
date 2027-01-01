// Schreibzeit-Tile: eigene Schreibzeit in diesem Buch (Notebook-, Focus- und
// Bucheditor, native Apps). Quelle ist der Teil `writing` der gebündelten
// Antwort (writing_time, nur aktive Tage). Kennzahlen und Wochentags-Muster
// rechnet derselbe Kern wie «Meine Statistik» (cards/my-stats-compute/rhythm.js),
// dort über alle eigenen Bücher.
import { computeDerived, computeWeekdayPattern } from '../cards/my-stats-compute/rhythm.js';
import { isoAddDays, isoNoonUtc } from '../utils/iso-day.js';

export const writingMethods = {
  overviewHasWritingTime() {
    return (this.overviewWritingTime?.total_seconds || 0) > 0;
  },

  // { totalMin, todayMin, last7Min, activeDays, dailyAvgMin, bestDayMin, bestDayDate }
  overviewWritingSummary() {
    const wt = this.overviewWritingTime;
    const today = this._todayIso();
    return this._memo('writingSummary', [wt, today], () => {
      const daily = wt?.daily || [];
      const from = isoAddDays(today, -6);
      const minutes = (hit) => daily.reduce((s, r) => s + (hit(r.date) ? Number(r.seconds) || 0 : 0), 0) / 60;
      return {
        ...computeDerived(daily),
        totalMin: (Number(wt?.total_seconds) || 0) / 60,
        todayMin: minutes(d => d === today),
        last7Min: minutes(d => d >= from && d <= today),
      };
    });
  },

  // Ø Schreibminuten je Wochentag (Mo..So) seit dem ersten Schreibtag, mit Label
  // und Tooltip.
  overviewWritingWeekdays() {
    const wt = this.overviewWritingTime;
    const today = this._todayIso();
    return this._memo('writingWeekdays', [wt, today, this._uiLocale()], () =>
      computeWeekdayPattern(wt?.daily || [], null, today, isoNoonUtc(today)).map((d, i) => {
        // 2024-01-01 ist ein Montag.
        const label = this._isoDayLabel(isoAddDays('2024-01-01', i), { weekday: 'short' });
        return {
          ...d, label,
          tip: window.__app.t('mystats.weekdayTip', {
            day: label, time: this._fmtMinutes(d.minutes), total: this._fmtMinutes(d.totalMinutes),
          }),
        };
      }));
  },
};
