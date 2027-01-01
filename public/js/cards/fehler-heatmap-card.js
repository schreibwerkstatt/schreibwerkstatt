// Alpine.data('fehlerHeatmapCard') — Sub-Komponente der Fehler-Heatmap.
//
// Neben der Heatmap-Matrix zeigt die Karte den Fehlerdichte-Trend über die
// Fassungen (Chart.js). Die Chart-Instanz + Theme-Observer leben als Modul-State
// in fehler-heatmap.js (Alpine-Proxy würde die Chart-Instanz beschädigen);
// destroy() + Ausblenden räumen beide auf.

import {
  FEHLER_VIEW_DEFAULTS,
  fehlerHeatmapMethods,
  fehlerInitialView,
  _destroyFehlerTrendChart,
  _disconnectFehlerTrendThemeObserver,
} from '../book/fehler-heatmap.js';
import { setupCardLifecycle } from './card-lifecycle.js';

// Stand ohne Buch: beim Buchwechsel (sonst stuenden nach einem Ladefehler die Zeilen
// des vorigen Buchs unter dem neuen Namen) und auf der Startseite.
const leer = () => ({
  fehlerHeatmapData: null,
  fehlerHeatmapStatus: '',
  fehlerHeatmapLoading: false,
  activeFehlerDetailKey: null,
  fehlerTrendData: [],
  fehlerExpanded: {},
  _memos: {},
});
const raeumen = (ctx) => { ctx._applyFehlerColumns(null); _destroyFehlerTrendChart(); };

export function registerFehlerHeatmapCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('fehlerHeatmapCard', () => ({
    fehlerHeatmapData: null,
    fehlerHeatmapLoading: false,
    fehlerHeatmapStatus: '',
    fehlerHeatmapMode: 'open',
    activeFehlerDetailKey: null,
    fehlerTrendData: [],
    // Aufgeklappte Oberkapitel: { [key]: true }. Zugeklappt ist der Grundzustand.
    fehlerExpanded: {},
    // Ansichts-Schalter (view-menu), im Browser gemerkt: { hideEmptyCols, hideUnchecked }.
    fehlerView: fehlerInitialView(),
    // Memo-Speicher fuer fehlerHeatmapRows/-Totals (siehe book/fehler-heatmap.js#_memo).
    // Explizit deklariert statt lazy — CLAUDE.md "State explizit deklariert".
    // Reset ueber this._memos = {} im Lade-Pfad und bei jedem State-Reset.
    _memos: {},
    // Anfrage-Zähler für loadFehlerHeatmap: nur die jüngste Antwort schreibt.
    _fehlerHeatmapSeq: 0,
    // Dasselbe für loadFehlerTrend.
    _fehlerTrendSeq: 0,
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showFehlerHeatmapCard',
        filterUsage: [
          { scope: 'fehlerHeatmap', defaults: { fehlerHeatmapMode: 'open' } },
          { scope: 'fehlerHeatmap', key: 'fehlerView', defaults: FEHLER_VIEW_DEFAULTS },
        ],
        load: async () => {
          const loaded = await this.loadFehlerHeatmap();
          await this.loadFehlerTrend();
          return loaded;
        },
        // Factory, nicht Objekt-Literal: applyReset macht `Object.assign(ctx, state)`
        // und wuerde sonst bei JEDEM Reset dieselbe `_memos`-/`fehlerTrendData`-
        // Referenz einhaengen — ein geteilter Cache ueber alle Resets hinweg.
        resetState: leer,
        // Vor dem Reset, der den Canvas des Charts aus dem DOM nimmt.
        beforeBookChanged: () => raeumen(this),
        onViewReset: (e, ctx) => { raeumen(ctx); Object.assign(ctx, leer()); },
        // Chart beim Ausblenden zerstören, damit Chart.js' Resize-Handler nicht auf
        // dem versteckten Canvas crasht. Reopen baut es frisch (renderFehlerTrendChart).
        onHide: () => _destroyFehlerTrendChart(),
      });
    },

    destroy() {
      this._lifecycle?.destroy();
      _destroyFehlerTrendChart();
      _disconnectFehlerTrendThemeObserver();
    },

    ...fehlerHeatmapMethods,
  }));
}
