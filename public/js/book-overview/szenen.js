// Szenen-Tile: Count + Stacked-Bar Wertungs-Verteilung.
// Szenen in ausgeschlossenen Kapiteln zählen nicht (wie Top-Listen und Matrizen).
export const szenenMethods = {
  _overviewSzenenCounted() {
    const sz = this.overviewSzenen || [];
    const rollup = this._chapterRollup();
    return this._memo('szenenCounted', [sz, rollup],
      () => sz.filter(s => !rollup.isExcludedRef(s.chapter_id, s.kapitel)));
  },

  overviewSzenenCount() { return this._overviewSzenenCounted().length; },

  overviewSzenenWertung() {
    const sz = this._overviewSzenenCounted();
    return this._memo('szenenWertung', [sz], () => {
      const out = { stark: 0, mittel: 0, schwach: 0, ohne: 0 };
      for (const s of sz) {
        if (s.wertung === 'stark') out.stark++;
        else if (s.wertung === 'mittel') out.mittel++;
        else if (s.wertung === 'schwach') out.schwach++;
        else out.ohne++;
      }
      return out;
    });
  },
};
