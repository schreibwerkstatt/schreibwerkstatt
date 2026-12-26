// Kacheln «Häufigste Fehlertypen», «Neu und gestrichen», «Wo du schreibst» und
// das Schreibtempo — in myStatsCard gespreadet. Rechnung: my-stats-compute/work.js,
// Markup: partials/my-stats-work.html, Regeln: docs/my-stats.md.
import { localIsoDate } from '../utils.js';
import { computeActivity, computeErrorTypes, computeWritingPace, withLiveToday } from './my-stats-compute.js';

// So viele Fehlertypen zeigt die Kachel; der Rest steht in der Fehler-Heatmap.
const ERROR_TYPES_SHOWN = 8;

export const myStatsWorkMethods = {
  // Zeichen pro Schreibstunde im Zeitraum, samt heutigem Live-Stand.
  myStatsPace() {
    const w = this.myStatsWindow();
    const detail = this.myStatsData?.books_detail;
    return this._memo('pace', [this.myStatsHistory, this.myStatsWriting, this.myStatsWritingOthers, detail, w.from, w.to], () =>
      computeWritingPace(withLiveToday(this.myStatsHistory, detail, localIsoDate()), this.myStatsWriting,
        { others: this.myStatsWritingOthers, from: w.from, to: w.to }));
  },

  myStatsErrorTypes() {
    const w = this.myStatsWindow();
    return this._memo('errorTypes', [this.myStatsFindings, this.myStatsCheckedWords, w.active, w.from, w.to], () => {
      const r = computeErrorTypes(this.myStatsFindings, this.myStatsCheckedWords, w, localIsoDate());
      return { ...r, rows: r.rows.slice(0, ERROR_TYPES_SHOWN) };
    });
  },
  myStatsErrorTypeLabel(typ) {
    const key = 'fehlerHeatmap.typ.' + typ;
    const label = window.__app.t(key);
    return label === key ? typ : label;
  },
  myStatsErrorTrendTip(row) {
    if (row.trend == null) return null;
    const r = this.myStatsErrorTypes();
    return window.__app.t('mystats.errorTypes.trendTip', {
      cur: this.myStatsDec(row.rate), prev: this.myStatsDec(row.prevRate),
      from: this.myStatsDateLabel(r.prevFrom), to: this.myStatsDateLabel(r.prevTo),
    });
  },

  myStatsActivityStats() {
    const w = this.myStatsWindow();
    return this._memo('activity', [this.myStatsActivity, w.from, w.to], () => computeActivity(this.myStatsActivity, w));
  },
  // Hinweis, solange der Zeitraum in die Zeit vor der genauen Erfassung reicht.
  myStatsActivityHint() {
    const since = this.myStatsActivitySince;
    const w = this.myStatsWindow();
    if (!since || (w.from && w.from >= since)) return '';
    return window.__app.t('mystats.activity.since', { date: this.myStatsDateLabel(since) });
  },
};
