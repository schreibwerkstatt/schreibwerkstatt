// Szenen-Tile: Count + gestapelter Balken der Wertungs-Verteilung.
// Szenen in ausgeschlossenen Kapiteln zählen nicht (wie Top-Listen und Matrizen),
// «nicht mehr im Text»-Szenen ebenso wenig; eine Szene ohne Wertung gilt als
// «mittel» — die Regeln der Szenen-Karte (book/szenen-stats.js).
import { activeSzenen, szenenWertungCounts } from '../book/szenen-stats.js';
import { wertungSegments } from '../cards/stacked-bar.js';

export const szenenMethods = {
  _overviewSzenenCounted() {
    const sz = this.overviewSzenen || [];
    const rollup = this._chapterRollup();
    return this._memo('szenenCounted', [sz, rollup],
      () => activeSzenen(sz).filter(s => !rollup.isExcludedRef(s.chapter_id, s.kapitel)));
  },

  overviewSzenenCount() { return this._overviewSzenenCounted().length; },

  overviewSzenenWertung() {
    const sz = this._overviewSzenenCounted();
    return this._memo('szenenWertung', [sz], () => szenenWertungCounts(sz));
  },

  overviewSzenenSegments() {
    return wertungSegments(this.overviewSzenenWertung(), window.__app.t);
  },
};
