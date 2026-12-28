// Alpine.data('tabs') — Tab+Panel-Set.
//
// Hält den aktiven Tab und verknüpft Tab und Panel per ID. Zustand, ARIA,
// Tastatur und Scrollen der Reihe kommen aus `x-tab-row` (tab-row.js), das der
// `tablist`-Spread anhängt. Reihen ohne Panels (Ansicht, Filter) nehmen
// `x-tab-row` direkt.
//
// Die Komponente rendert die Buttons NICHT selbst (anders als combobox/
// radioGroup): Tab-Labels sind pro Karte unterschiedlich i18n-präfixiert und
// einzelne Tabs können bedingt sichtbar sein. Das Markup bleibt im Template,
// die Komponente liefert nur State + x-bind-Spreads.
//
// Pflicht-Markup (Wrapper umschliesst Button-Reihe UND Panels):
//
//   <div x-data="tabs(['layout','font','cover'])"
//        x-modelable="value" x-model="activeTab">
//     <div class="tabs tabs--scrollable" x-bind="tablist" :aria-label="…">
//       <template x-for="tab in tabs" :key="tab">
//         <button class="tabs-btn" x-bind="tabBtn(tab)"
//                 x-text="$app.t('xxx.tab.' + tab)"></button>
//       </template>
//     </div>
//     <div class="xxx-tab-panel" x-bind="panel('layout')"> … </div>
//     <div class="xxx-tab-panel" x-bind="panel('font')"> … </div>
//   </div>
//
// - `x-modelable="value" x-model="ref"` koppelt den aktiven Tab ans äussere
//   Feld. Die Karte behält damit das Feld (z. B. für programmatisches Reset
//   `this.activeTab = 'layout'` auf `view:reset`); Default = der Initialwert
//   dieses Feldes.
// - `tabs([...])`: Whitelist gültiger Keys (auch Quelle für `x-for="tab in tabs"`).
// - Einzelne bedingte Tabs (z. B. nur für Buchtyp `blog`): Button behält sein
//   eigenes `x-show`; `tabBtn(key)` daneben spreaden.
// - Bei Umschaltung wird `tab-change` dispatcht (Detail = neuer Key) für
//   optionale Side-Effects.
// - Tab und Panel verweisen per ID aufeinander (`aria-controls` am Tab,
//   `aria-labelledby` am Panel). Die IDs bildet die Komponente selbst aus einem
//   Instanz-Präfix — Panels müssen darum über `panel(key)` derselben Instanz laufen.
//   Liegen die Panels ausserhalb des Wrappers: `tabs([...], { panels: false })`,
//   sonst zeigt `aria-controls` ins Leere.

import { registerTabRow } from './tab-row.js';

let _tabsInstance = 0;
const _idPart = (tab) => String(tab).replace(/[^a-zA-Z0-9_-]/g, '_');

export function registerTabs() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  registerTabRow();
  window.Alpine.data('tabs', (keys = [], { panels = true } = {}) => {
    const list = Array.isArray(keys) ? keys : [];
    return {
      // Öffentlich, damit das Template `x-for="tab in tabs"` darauf iteriert.
      tabs: list,
      // Aktiver Tab. Wird via x-modelable vom äusseren Feld überschrieben;
      // tabs[0] dient nur als Fallback ohne x-model.
      value: list[0] ?? '',
      _idPrefix: `tabs${++_tabsInstance}`,

      isTab(tab) { return this.value === tab; },

      setTab(tab) {
        if (this.tabs.length && !this.tabs.includes(tab)) return;
        if (this.value === tab) return;
        this.value = tab;
        this.$dispatch('tab-change', tab);
      },

      // Spread auf den `.tabs`-Button-Container.
      get tablist() {
        return {
          ['x-tab-row']: () => ({ value: this.value, set: (tab) => this.setTab(tab) }),
        };
      },

      // Spread pro Tab-<button>.
      tabBtn(tab) {
        return {
          type: 'button',
          id: `${this._idPrefix}-tab-${_idPart(tab)}`,
          ...(panels ? { 'aria-controls': `${this._idPrefix}-panel-${_idPart(tab)}` } : {}),
          'data-tab': tab,
        };
      },

      // Spread pro Tab-Panel.
      panel(tab) {
        return {
          role: 'tabpanel',
          id: `${this._idPrefix}-panel-${_idPart(tab)}`,
          'aria-labelledby': `${this._idPrefix}-tab-${_idPart(tab)}`,
          ['x-show']: () => this.value === tab,
        };
      },
    };
  });
}
