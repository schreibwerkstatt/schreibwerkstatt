// Diary-Kalender: Tastatur im Monatsraster. Teil von book/diary-calendar.js (Facade).

import { isoAddDays } from '../../utils/iso-day.js';
import { _shiftIsoMonth } from './pure.js';

const DAY_STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const MONTH_STEPS = { PageUp: -1, PageDown: 1 };

export const diaryKeyboardMethods = {
  // Hat der Tag eine Aktion (Eintrag öffnen oder anlegen)? Gleiche Bedingung wie
  // `hasPage || canCreate` der Rasterzelle, aber auch ausserhalb des Rasters.
  _diaryDayUsable(iso) {
    return this.diaryCalendarPagesMap().has(iso)
      || (this._diaryReady() && !!this.canEdit?.() && iso <= this._diaryToday());
  },

  // Zieltag eines Tastendrucks, `null` = stehen bleiben. ←/→ ±1 Tag, ↑/↓ ±1 Woche,
  // Bild↑/↓ ±1 Monat. Tage ohne Aktion sind nicht fokussierbar und werden
  // übersprungen; liegt in der Richtung keiner mehr, bleibt der Fokus, wo er ist —
  // auf einem gesperrten Knopf ginge er verloren und mit ihm die Tastatur.
  _diaryKeyTarget(iso, key) {
    const keys = [...this.diaryCalendarPagesMap().keys()].sort();
    const today = this._diaryToday();
    const lo = keys[0] && keys[0] < today ? keys[0] : today;
    const hi = keys.length && keys[keys.length - 1] > today ? keys[keys.length - 1] : today;
    if (DAY_STEPS[key]) {
      const direct = isoAddDays(iso, DAY_STEPS[key]);
      if (this._diaryDayUsable(direct)) return direct;
      const dir = Math.sign(DAY_STEPS[key]);
      for (let t = direct; dir > 0 ? t <= hi : t >= lo; t = isoAddDays(t, dir)) {
        if (this._diaryDayUsable(t)) return t;
      }
      return null;
    }
    const delta = MONTH_STEPS[key];
    if (!delta) return null;
    for (let n = delta; ; n += delta) {
      const want = _shiftIsoMonth(iso, n);
      const month = want.slice(0, 7);
      if (delta > 0 ? month > hi.slice(0, 7) : month < lo.slice(0, 7)) {
        // Vor dem ersten Eintrag nachtragen bleibt möglich.
        return delta < 0 && n === delta && this._diaryDayUsable(want) ? want : null;
      }
      // Nächstgelegener Tag desselben Monats.
      for (let d = 0; d < 31; d++) {
        for (const t of [isoAddDays(want, -d), isoAddDays(want, d)]) {
          if (t.slice(0, 7) === month && this._diaryDayUsable(t)) return t;
        }
      }
    }
  },

  diaryCalendarKeydown(ev) {
    if (!DAY_STEPS[ev.key] && !MONTH_STEPS[ev.key]) return;
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const date = ev.target?.closest?.('[data-date]')?.dataset?.date;
    if (!date) return;
    ev.preventDefault();
    const target = this._diaryKeyTarget(date, ev.key);
    if (!target) return;
    const grid = ev.currentTarget;
    const focus = () => {
      const btn = grid.querySelector(`[data-date="${target}"]`);
      if (!btn || btn.disabled) return false;
      btn.focus();
      return true;
    };
    // Bild↑/↓ blättert immer, Pfeile nur über den Rasterrand hinaus.
    if (DAY_STEPS[ev.key] && focus()) return;
    this._diaryShowMonthOf(target);
    this.$nextTick?.(focus);
  },
};
