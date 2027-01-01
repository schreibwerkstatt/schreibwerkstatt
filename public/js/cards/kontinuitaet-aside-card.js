// Alpine.data('kontinuitaetAsideCard') — Leiste «Kontinuität» neben dem
// Notebook-Editor (asideSlot === 'kontinuitaet', partials/kontinuitaet-aside.html).
// Die Befunde liegen in $store.kontinuitaet, Anzeige und Sprung in
// book/kontinuitaet-aside.js. Nachgeprüft wird nur in der Karte: dort kostet es
// einen KI-Lauf, hier nicht.

import { setupCardLifecycle } from './card-lifecycle.js';
import { kontinuitaetAsideState, kontinuitaetAsideMethods } from '../book/kontinuitaet-aside.js';

export function registerKontinuitaetAsideCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('kontinuitaetAsideCard', () => ({
    ...kontinuitaetAsideState(),
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'kontinuitaet-aside',
        showFlag: 'showKontinuitaetAsideCard',
        load: () => Alpine.store('kontinuitaet').load(),
        onHide: () => { this.kontAsideHandled = {}; },
        resetState: () => kontinuitaetAsideState(),
      });
    },
    destroy() { this._lifecycle?.destroy(); },

    ...kontinuitaetAsideMethods,
  }));
}
