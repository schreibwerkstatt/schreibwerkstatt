// Zoomstufen des Zeitbands: Jahre → Monate → Wochen. Die Grundstellung passt alles
// ein (Einheit nach Breite, band.js); jede weitere Stufe gibt einer Säule eine feste
// Breite, die Spur wird breiter als das Band und scrollt seitlich.
//
// Oben die reine Logik (tests/unit/ereignisse-band-stufen.test.mjs), unten Zustand und
// Methoden, die die Karte (../ereignisse-card.js) spreadet.
import { buildTimelineItems } from './band.js';
import { monthScale, buildMonthScale } from './band-monate.js';
import { buildWeekScale } from './band-wochen.js';

// Sprossen von grob nach fein, jede zeigt rund doppelt so viel Detail wie die davor.
// `px` = Breite eines Platzes.
const LADDER = [
  { unit: 'year', px: 24 }, { unit: 'year', px: 48 }, { unit: 'year', px: 96 },
  { unit: 'month', px: 16 }, { unit: 'month', px: 28 }, { unit: 'month', px: 66 },
  { unit: 'week', px: 26 }, { unit: 'week', px: 48 },
];
const FALLBACK_VIEW_PX = 800; // Breite noch nicht gemessen

/**
 * Pure: die Stufen, die für diese Achsen-Items etwas anderes zeigen, von grob nach
 * fein: `[{ rung, unit, width, auto }]`. `auto` ist die Grundstellung (genau eine).
 * Monate gibt es nur, wenn ein Ereignis einen Monat trägt, Wochen nur mit einem Tag.
 */
export function zoomStages(items, viewPx = 0) {
  const list = items || [];
  if (!list.length) return [];
  const view = viewPx > 0 ? viewPx : FALLBACK_VIEW_PX;
  const autoUnit = monthScale(list, viewPx) ? 'month' : 'year';
  let minYear = Infinity, maxYear = -Infinity;
  for (const it of list) {
    minYear = Math.min(minYear, it.year);
    maxYear = Math.max(maxYear, it.year, it.endYear ?? it.year);
  }
  const has = (key, endKey) => list.some(it => it[key] != null || it[endKey] != null);
  const slots = {
    year: maxYear - minYear + 1,
    month: has('month', 'endMonth') ? buildMonthScale(list).n : 0,
    week: has('day', 'endDay') ? buildWeekScale(list).n : 0,
  };
  const stages = [];
  LADDER.forEach(({ unit, px }, rung) => {
    const width = Math.max(view, slots[unit] * px);
    const fits = width === view;
    const firstOfUnit = LADDER[rung - 1]?.unit !== unit;
    // Eingepasst zeigt eine Einheit nur ein Bild, egal auf welcher Sprosse; die
    // Einheit der Grundstellung hat dieses Bild immer.
    if (firstOfUnit && unit === autoUnit) stages.push({ rung, unit, width: view, auto: true });
    else if (fits && !firstOfUnit) return;
    if (slots[unit] < 2 || (fits && unit === autoUnit)) return;
    stages.push({ rung, unit, width, auto: false });
  });
  return stages;
}

/** Pure: Index der gewählten Sprosse in den Stufen; null = Grundstellung. Gibt es die
 *  Sprosse nicht (Filter geändert), die nächstgelegene. */
export function zoomIndex(stages, rung) {
  const auto = stages.findIndex(s => s.auto);
  if (rung == null || !stages.length) return auto;
  let best = auto;
  stages.forEach((s, i) => {
    if (s.auto) return;
    if (best === auto || Math.abs(s.rung - rung) < Math.abs(stages[best].rung - rung)) best = i;
  });
  return best;
}

/** Pure: Marker und Striche im Ausschnitt [fromPct..toPct] des Modells. */
export function bandWindow(model, fromPct, toPct) {
  return {
    markers: model.markers.filter(m => m.x <= toPct && m.x + (m.widthPct || 0) >= fromPct),
    ticks: typeof model.ticks === 'function'
      ? model.ticks(fromPct, toPct)
      : model.ticks.filter(t => t.x <= toPct && t.x >= fromPct),
  };
}

export const bandZoomState = () => ({
  // Sprosse der Leiter oder null (alles eingepasst).
  bandZoom: null,
  // Scrollstand in ganzen Bandbreiten: grob genug, dass nicht jeder Scroll-Frame
  // neu rendert.
  _bandChunk: 0,
  // Ereignis, das beim Stufenwechsel an seinem Platz bleibt: { id, offset px }.
  _bandAnchor: null,
});

export const bandZoomMethods = {
  bandZoomStages() {
    const events = this.filteredEreignisse();
    return this._memo('zoomStages', [events, this._bandWidth],
      () => zoomStages(buildTimelineItems(events), this._bandWidth));
  },
  bandZoomIndex() {
    return zoomIndex(this.bandZoomStages(), this.bandZoom);
  },
  bandZoomStage() {
    return this.bandZoomStages()[this.bandZoomIndex()] || null;
  },
  bandZoomLabel() {
    const unit = this.bandZoomStage()?.unit;
    return unit ? window.__app.t('events.zoom.' + unit) : '';
  },
  // CSS-Breite der Spur; '' = so breit wie das Band.
  bandTrackWidth() {
    const width = this.bandZoomStage()?.width || 0;
    return width > this._bandWidth ? width + 'px' : '';
  },

  setBandZoomIndex(index) {
    const stage = this.bandZoomStages()[index];
    if (!stage || index === this.bandZoomIndex()) return;
    this._bandAnchor = this._pickBandAnchor();
    this.bandZoom = stage.auto ? null : stage.rung;
  },
  stepBandZoom(step) { this.setBandZoomIndex(this.bandZoomIndex() + step); },
  fitBandZoom() { this.setBandZoomIndex(this.bandZoomStages().findIndex(s => s.auto)); },

  // Sichtbarer Ausschnitt samt je einer Bandbreite Vorrat links und rechts. Über
  // Jahrzehnte hat eine Wochen-Spur Tausende Striche.
  bandView() {
    const model = this.bandModel();
    const width = this.bandZoomStage()?.width || 0;
    const view = this._bandWidth;
    const chunk = width > view ? this._bandChunk : 0;
    return this._memo('bandView', [model, width, view, chunk], () => (width > view && view > 0
      ? bandWindow(model, ((chunk - 1) * view / width) * 100, ((chunk + 2.5) * view / width) * 100)
      : bandWindow(model, -Infinity, Infinity)));
  },
  onBandScroll() {
    const el = this.$refs.bandScroll;
    if (el && this._bandWidth) this._bandChunk = Math.floor(el.scrollLeft / this._bandWidth);
  },

  // Position eines Ereignisses auf der Spur in px, sonst null (undatiert).
  _bandEventPx(id) {
    const x = this.bandModel().xById.get(id);
    return x == null ? null : (x / 100) * Math.max(this.bandZoomStage()?.width || 0, this._bandWidth);
  },
  // Das Ereignis, dessen Säule der Mitte des Ausschnitts am nächsten liegt.
  _nearestBandEvent(el) {
    const middle = el.scrollLeft + el.clientWidth / 2;
    let best = null;
    for (const id of this.bandModel().xById.keys()) {
      const px = this._bandEventPx(id);
      if (!best || Math.abs(px - middle) < Math.abs(best.px - middle)) best = { id, px };
    }
    return best;
  },
  _bandInView(el, px) {
    return px != null && px >= el.scrollLeft && px <= el.scrollLeft + el.clientWidth;
  },
  // Beim Zoomen steht das ausgewählte Ereignis still, wenn es im Bild ist, sonst das
  // mittigste: so führt der Zoom nie in eine leere Strecke.
  _pickBandAnchor() {
    const el = this.$refs.bandScroll;
    if (!el) return null;
    const selId = this.selectedEventIndex();
    const selPx = selId == null ? null : this._bandEventPx(selId);
    const hit = this._bandInView(el, selPx) ? { id: selId, px: selPx } : this._nearestBandEvent(el);
    return hit && { id: hit.id, offset: hit.px - el.scrollLeft };
  },
  // Nach jedem neuen Modell (Stufe, Filter, Breite): Anker einlösen; steht nach
  // einem Filterwechsel kein Ereignis mehr im Bild, zum nächsten rücken.
  settleBandView() {
    const el = this.$refs.bandScroll;
    const anchor = this._bandAnchor;
    this._bandAnchor = null;
    if (!el || !el.clientWidth) return;
    const px = anchor && this._bandEventPx(anchor.id);
    if (px != null) el.scrollLeft = px - anchor.offset;
    else {
      const near = this._nearestBandEvent(el);
      if (near && !this._bandInView(el, near.px)) el.scrollLeft = near.px - el.clientWidth / 2;
    }
    this.onBandScroll();
  },
  // Ereignis in die Mitte des Bands holen. Gerechnet statt am Marker gemessen: der
  // steht ausserhalb des Ausschnitts nicht im DOM.
  bandScrollToEvent(id) {
    const el = this.$refs.bandScroll;
    const px = this._bandEventPx(id);
    if (el && px != null) el.scrollTo({ left: px - el.clientWidth / 2, behavior: 'smooth' });
  },
};
