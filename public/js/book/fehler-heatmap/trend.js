// Fehlerdichte-Trend über die Fassungen (Chart.js) der Fehler-Heatmap.
// Methoden werden über public/js/book/fehler-heatmap.js#fehlerHeatmapMethods in
// Alpine.data('fehlerHeatmapCard') gespreadet; Root-Zugriffe via window.__app.

import { fetchJson, formatNumber, localeTag, tzOpts } from '../../utils.js';
import { loadChart } from '../../lazy-libs.js';
import { loadToken } from '../../cards/book-guard.js';
import { createChartHolder } from '../../cards/chart-holder.js';
import { chartPalette, crosshairPlugin, lineDataset, timeSeriesOptions, withAlpha } from '../../cards/chart-style.js';

// Chart.js-Instanz + Theme-Observer als Modul-State (ausserhalb Alpines Proxy,
// der die Chart-Instanz sonst beschädigt) — analog bookstats.js.
const _trend = createChartHolder();

function _ensureTrendThemeObserver(component) {
  _trend.ensureThemeRedraw(() => {
    if (!window.__app.showFehlerHeatmapCard) return;
    component.renderFehlerTrendChart();
  });
}

export function _disconnectFehlerTrendThemeObserver() { _trend.disconnect(); }

export function _destroyFehlerTrendChart() { _trend.destroy(); }

/** Nenner der Fehlerdichte einer Fassung: geprüfte Wörter, sofern die Fassung
 *  sie trägt (lib/lektorat-metrics.js#words_checked). Ältere Fassungen kennen nur
 *  den Buchumfang — ihr Punkt ist dann eine Näherung (`approx`) und wird im Chart
 *  so gezeichnet. Gegen den Buchumfang sänke die Dichte mit jeder ungeprüft
 *  dazugeschriebenen Seite, ohne dass der Text besser geworden wäre. */
export function fehlerTrendDenominator(v) {
  const wc = v?.metrics?.words_checked;
  if (typeof wc === 'number') return { words: wc, approx: false };
  return { words: v?.words || 0, approx: true };
}

export const fehlerTrendMethods = {
  // ── Fehlerdichte-Trend über die Fassungen ─────────────────────────────────
  async loadFehlerTrend() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return;
    // Wie loadFehlerHeatmap: nur die jüngste Anfrage schreibt (schneller Buchwechsel).
    const current = loadToken(this, '_fehlerTrendSeq', bookId);
    try {
      const data = await fetchJson(`/history/fehler-trend/${bookId}`);
      if (!current()) return;
      this.fehlerTrendData = data?.versions || [];
    } catch (e) {
      if (!current()) return;
      console.error('[loadFehlerTrend]', e);
      this.fehlerTrendData = [];
    }
    this.$nextTick(() => requestAnimationFrame(() => this.renderFehlerTrendChart()));
  },

  // Fassungen mit Lektorat-Kennzahl + gültigem Nenner — nur diese tragen einen
  // Dichte-Punkt. Reihenfolge aus dem Backend (seq aufsteigend).
  _fehlerTrendPoints() {
    return (this.fehlerTrendData || []).filter(v => v.metrics && fehlerTrendDenominator(v).words > 0);
  },

  // Trägt mindestens ein Punkt nur den Buchumfang als Nenner? → Hinweis unter dem Chart.
  fehlerTrendHasApprox() {
    return this._fehlerTrendPoints().some(v => fehlerTrendDenominator(v).approx);
  },

  // Genug Datenpunkte für einen sichtbaren Verlauf? Sonst Hinweis statt Chart.
  fehlerTrendHasData() {
    return this._fehlerTrendPoints().length >= 2;
  },

  // Fehler pro 1000 geprüfte Wörter für eine Fassung im aktuellen Modus.
  _fehlerTrendPer1k(v) {
    const total = v.metrics?.[this.fehlerHeatmapMode]?.total;
    const { words } = fehlerTrendDenominator(v);
    if (total == null || !(words > 0)) return null;
    return Math.round((total / words) * 1000 * 10) / 10;
  },

  async renderFehlerTrendChart() {
    const canvas = document.getElementById('fehler-trend-chart');
    if (!canvas) return;
    if (!this.fehlerTrendHasData()) { _destroyFehlerTrendChart(); return; }

    if (typeof window.Chart === 'undefined') {
      try { await loadChart(); }
      catch (e) {
        const ph = document.createElement('div');
        ph.className = 'muted-msg muted-msg--block';
        ph.textContent = e.message;
        canvas.replaceWith(ph);
        return;
      }
    }

    // Immer frisch aufbauen (Update-Pfad liest keine neuen Canvas-Dimensionen
    // nach einem display:none↔block-Wechsel — bliebe sonst leer).
    _destroyFehlerTrendChart();

    const points = this._fehlerTrendPoints();
    const tag = localeTag(Alpine.store('shell').uiLocale);
    const labels = points.map(v => v.label || window.__app.t('fehlerHeatmap.trend.versionLabel', { n: v.seq }));
    const data = points.map(v => this._fehlerTrendPer1k(v));
    const approx = points.map(v => fehlerTrendDenominator(v).approx);

    const pal = chartPalette();
    const color = pal.primary;

    _ensureTrendThemeObserver(this);

    const options = timeSeriesOptions(pal);
    options.plugins.tooltip.callbacks = {
      title: (items) => {
        const v = points[items[0]?.dataIndex];
        if (!v) return '';
        const when = v.created_at ? new Date(v.created_at).toLocaleDateString(tag, tzOpts({ day: 'numeric', month: 'short', year: 'numeric' })) : '';
        return when ? `${items[0].label} · ${when}` : items[0].label;
      },
      label: (ctx) => {
        const y = ctx.parsed.y;
        if (y == null) return '';
        return ` ${formatNumber(y, Alpine.store('shell').uiLocale, 1)} ${window.__app.t('fehlerHeatmap.trend.per1kUnit')}`;
      },
      afterLabel: (ctx) => (approx[ctx.dataIndex] ? ` ${window.__app.t('fehlerHeatmap.trend.approxPoint')}` : ''),
    };
    options.scales.y.beginAtZero = true;
    options.scales.y.ticks.callback = (v) => formatNumber(v, Alpine.store('shell').uiLocale, 1);

    // Fassungen sind wenige, jede zählt → Punkte immer sichtbar.
    _trend.set(new window.Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [lineDataset(pal, color, {
          label: window.__app.t('fehlerHeatmap.trend.yLabel'),
          data,
          area: true,
          sparse: true,
          // Näherungs-Punkte (Nenner = Buchumfang) hohl, ihre Strecken gestrichelt.
          pointBackgroundColor: approx.map(a => (a ? pal.surface : color)),
          pointBorderColor: approx.map(a => (a ? color : pal.surface)),
          segment: {
            borderDash: (ctx) => (approx[ctx.p0DataIndex] || approx[ctx.p1DataIndex] ? [4, 4] : undefined),
          },
          spanGaps: true,
        })],
      },
      options,
      plugins: [crosshairPlugin(withAlpha(pal.muted, 0.5))],
    }));
  },
};
