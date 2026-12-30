// Alpine.data('bookStatsCard') — Sub-Komponente der Buchstatistik-Karte.
//
// Chart.js-Instanz + Theme-Observer leben als Modul-State in bookstats.js —
// ein Alpine-Reaktivitäts-Proxy würde die Chart-Instanz beschädigen. destroy()
// räumt beide auf.

import { bookstatsMethods, _destroyStatsChart, _disconnectThemeObserver } from '../book/bookstats.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { getUserPref, setUserPref } from '../local-prefs.js';
import { EVT } from '../events.js';
import { CARD_REQUEST, takeCardRequest } from './card-request.js';

const METRIC_PREF_KEY = 'bookStatsMetric';
const METRIC_DEFAULT = 'chars';
const AVG_PREF_KEY = 'bookStatsShowAvg';

export function registerBookStatsCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('bookStatsCard', () => ({
    bookStatsData: [],
    bookStatsLoading: false,
    bookStatsSyncStatus: '',
    // Ladefehler einer oder aller Quellen (eigene Zeile neben dem Sync-Status).
    bookStatsLoadError: '',
    _memos: {},
    bookStatsMetric: METRIC_DEFAULT,
    bookStatsRange: 0,
    bookStatsShowAvg: true,
    bookStatsAvg: null,
    bookStatsCoverage: null,
    bookStatsDelta: null,
    // Gewählte Metrik hat im Zeitraum keinen Wert → Leerhinweis statt leerem Chart.
    bookStatsMetricEmpty: false,
    writingTimeData: null,
    lektoratTimeData: null,
    sttTimeData: null,
    statusHistoryData: null,
    // Kennzahl eines Kachelsprungs, bis der Watcher sie gesehen hat.
    _metricFromJump: null,
    _lifecycle: null,

    init() {
      // Metric-Pref (per-user, book-unabhängig) aus localStorage holen,
      // damit User die zuletzt gewählte Chart-Metrik wieder bekommt.
      const email = Alpine.store('session').currentUser?.email;
      this.bookStatsMetric = getUserPref(email, METRIC_PREF_KEY, METRIC_DEFAULT);
      this.$watch('bookStatsMetric', (v) => {
        // Der Sprung aus einer Kachel ist keine Wahl des Users: nicht merken.
        const jumped = v === this._metricFromJump;
        this._metricFromJump = null;
        if (jumped) return;
        setUserPref(Alpine.store('session').currentUser?.email, METRIC_PREF_KEY, v);
      });
      this.bookStatsShowAvg = getUserPref(email, AVG_PREF_KEY, true) !== false;
      this.$watch('bookStatsShowAvg', (v) => {
        setUserPref(Alpine.store('session').currentUser?.email, AVG_PREF_KEY, v);
      });

      // Sprung aus einer Kachel der Übersicht: Kennzahl + Zeitraum abholen, bevor
      // geladen wird. Die Karte steht beim ersten Sprung womöglich noch nicht,
      // darum ein Karten-Wunsch statt eines Events, das ins Leere ginge.
      const takeView = () => {
        const view = takeCardRequest(CARD_REQUEST.BOOK_STATS_VIEW);
        if (!view) return false;
        if (view.metric && view.metric !== this.bookStatsMetric) {
          this._metricFromJump = view.metric;
          this.bookStatsMetric = view.metric;
        }
        if (view.range != null) this.bookStatsRange = view.range;
        return true;
      };
      takeView();

      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showBookStatsCard',
        load: () => { takeView(); return this.loadBookStats(Alpine.store('nav').selectedBookId); },
        resetState: {
          bookStatsData: [],
          bookStatsLoadError: '',
          _memos: {},
          bookStatsAvg: null,
          bookStatsCoverage: null,
          bookStatsDelta: null,
          bookStatsMetricEmpty: false,
          writingTimeData: null,
          lektoratTimeData: null,
          sttTimeData: null,
          statusHistoryData: null,
        },
        onViewReset: (e, ctx) => {
          ctx.bookStatsData = [];
          ctx.bookStatsSyncStatus = '';
          ctx.bookStatsLoadError = '';
          ctx._memos = {};
          ctx.bookStatsAvg = null;
          ctx.bookStatsCoverage = null;
          ctx.bookStatsDelta = null;
          ctx.bookStatsMetricEmpty = false;
          ctx.writingTimeData = null;
          ctx.lektoratTimeData = null;
          ctx.sttTimeData = null;
          ctx.statusHistoryData = null;
          _destroyStatsChart();
        },
        // Chart beim Ausblenden der Karte zerstoeren, damit Chart.js'
        // Resize-Handler (responsive) nicht auf dem versteckten Canvas crasht.
        // Reopen baut es ohnehin frisch (renderStatsChart destroy + new).
        onHide: () => _destroyStatsChart(),
        extraListeners: [{ type: EVT.CARD_REQUEST, handler: (e) => {
          if (e.detail?.key !== CARD_REQUEST.BOOK_STATS_VIEW || !takeView()) return;
          if (this.bookStatsData.length > 0) this.$nextTick(() => this.renderStatsChart());
        } }],
      });
    },

    destroy() {
      this._lifecycle?.destroy();
      _destroyStatsChart();
      _disconnectThemeObserver();
    },

    ...bookstatsMethods,
  }));
}
