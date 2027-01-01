// Aktions-/Dropdown-Menü (Meatball) — Verhaltens-Primitiv für die VERANKERTE
// Variante des `.context-menu`-Patterns (siehe DESIGN.md „Dropdown-/Aktions-
// Menü (Meatball)"). Besitzt den Open-State und kapselt das überall gleiche
// Verhalten: Toggle, Outside-Click-Close, Auto-Close beim Klick auf einen
// Menüeintrag, Tastatur und Fokusrückgabe (menu-keys.js, geteilt mit
// action-menu.js) und Verschieben, wenn das Menü seitlich aus dem Bild ragt.
//
// WICHTIG: Das Primitiv ersetzt NUR das Verhalten, NICHT das Markup-Vokabular.
// Trigger bleibt der Icon-Button `more-horizontal`, Einträge bleiben
// `.context-menu-item--icon` mit führendem Icon, Trenner `.context-menu-sep` —
// genau wie in DESIGN.md vorgeschrieben und durch context-menu-icons.test.mjs
// gegated. Nur die teleportierte (JS-positionierte) Variante bleibt
// hand-verdrahtet (case-spezifische Positionierung).
//
// Pflicht-Markup (2 x-bind-Spreads; Wrapper braucht nur `x-data="menu()"` —
// init() setzt die `.menu-anchor`-Klasse mit position: relative):
//
//   <span x-data="menu()">
//     <button class="icon-btn icon-btn--ghost" x-bind="trigger"
//             aria-haspopup="menu" :data-tip="t('…')" :aria-label="t('…')">
//       <svg class="icon" aria-hidden="true"><use href="/icons.svg#more-horizontal"/></svg>
//     </button>
//     <div class="context-menu context-menu--dropdown" x-bind="panel" x-cloak>
//       <button class="context-menu-item context-menu-item--icon" role="menuitem"
//               @click="action()">
//         <svg class="icon" aria-hidden="true"><use href="/icons.svg#pencil"/></svg>
//         <span x-text="t('…')"></span>
//       </button>
//     </div>
//   </span>
//
// - `trigger` spreadet auf den Trigger-Button (@click-Toggle + :aria-expanded).
// - `panel` spreadet aufs Popover (x-show + role="menu"). `x-cloak` selbst
//   setzen (x-bind transportiert x-cloak nicht zuverlässig).
// - Einträge brauchen KEIN `; menuOpen=false` mehr: ein Klick auf irgendein
//   `.context-menu-item` / `[role=menuitem]` schliesst das Menü automatisch
//   (Event-Delegation, nach dem Item-Handler).
// - Den Active-Zustand des Triggers kann der Konsument via `:class="{ 'is-active': open }"`
//   binden — `open` liegt im selben x-data-Scope.

import { EVT } from './events.js';
import { layoutWidth } from './viewport-band.js';
import { MENU_ITEM_SEL, menuFocusOrigin, menuItems, moveMenuFocus, restoreMenuFocus } from './menu-keys.js';

// Mindestabstand zum Fensterrand.
const EDGE = 8;

export function menuData() {
  return {
    open: false,
    _rootEl: null,
    _origin: null,
    _onOutside: null,
    _onKeydown: null,
    _onItemClick: null,

    toggle() { this.open ? this.close({ restoreFocus: true }) : this.openMenu(); },
    _panelEl() { return this._rootEl?.querySelector('.context-menu') || null; },
    openMenu() {
      this._origin = menuFocusOrigin(this._rootEl?.querySelector('[aria-haspopup]'), this._panelEl());
      this.open = true;
      // Hover-Tooltip des Triggers wegblenden — er hinge sonst über dem Menü.
      window.dispatchEvent(new CustomEvent(EVT.TOOLTIP_HIDE));
      // Ersten Eintrag fokussieren (Tastatur-Bedienung). Der native Button-
      // Outline ist das Fokus-Signal (kein eigener Ring, siehe Fokus-Regel).
      // `x-show` blendet per rAF ein, vorher hat das Menü weder Masse noch
      // fokussierbare Einträge. Der Microtask reiht sich hinter dessen Effekt ein:
      // im selben Frame eingeblendet und verschoben. `$nextTick` käme per Timeout,
      // oft erst einen Frame später, und das Menü stünde so lange am falschen Ort.
      queueMicrotask(() => requestAnimationFrame(() => {
        if (!this.open) return;
        this._keepInView();
        menuItems(this._panelEl())[0]?.focus({ preventScroll: true });
      }));
    },
    close({ restoreFocus = false } = {}) {
      this.open = false;
      const origin = this._origin;
      this._origin = null;
      if (restoreFocus) restoreMenuFocus(origin, this._panelEl());
    },

    // Das Menü hängt mit der rechten Kante am Knopf. Steht der links, ragt es
    // aus dem Fenster: dann so weit zurückschieben, wie nötig.
    _keepInView() {
      const el = this._panelEl();
      if (!el) return;
      el.style.translate = '';
      const { left, right } = el.getBoundingClientRect();
      const over = right - (layoutWidth() - EDGE);
      const dx = left < EDGE ? EDGE - left : over > 0 ? -Math.min(over, left - EDGE) : 0;
      if (dx) el.style.translate = `${Math.round(dx)}px 0`;
    },

    get trigger() {
      return {
        type: 'button',
        ['@click']: () => this.toggle(),
        [':aria-expanded']: () => (this.open ? 'true' : 'false'),
      };
    },
    get panel() {
      return {
        role: 'menu',
        ['x-show']: () => this.open,
      };
    },

    init() {
      this._rootEl = this.$el;
      this._rootEl.classList.add('menu-anchor');

      // Outside-Click schliesst (mousedown, wie combobox — vor dem Klick-Event,
      // damit ein Klick neben dem Menü es zumacht statt durchzuschalten).
      this._onOutside = (e) => {
        if (this.open && !this._rootEl.contains(e.target)) this.close();
      };
      document.addEventListener('mousedown', this._onOutside);

      // Capture am document: solange das Menü offen ist, gehören Esc und Pfeile
      // ihm. Ein Esc, das hier schliesst, erreicht weder Karte noch Vollbild.
      this._onKeydown = (e) => {
        if (!this.open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.close({ restoreFocus: true });
        } else if (e.key === 'Tab') this.close({ restoreFocus: true });
        else moveMenuFocus(e, this._panelEl());
      };
      document.addEventListener('keydown', this._onKeydown, true);

      // Auto-Close beim Klick auf einen Eintrag: das Item-@click läuft zuerst
      // (Bubble-Phase, näher am Target), danach diese Delegation → Aktion
      // ausgeführt, dann zu. Trigger-Klick ist kein Menüeintrag → bleibt offen-
      // toggelnd. stopPropagation() in einem Item-Handler unterdrückt das
      // bewusst (dann schliesst der Konsument selbst).
      this._onItemClick = (e) => {
        if (!this.open) return;
        if (e.target.closest(MENU_ITEM_SEL)) this.close({ restoreFocus: true });
      };
      this._rootEl.addEventListener('click', this._onItemClick);
    },

    destroy() {
      if (this._onOutside) document.removeEventListener('mousedown', this._onOutside);
      if (this._onKeydown) document.removeEventListener('keydown', this._onKeydown, true);
      if (this._onItemClick && this._rootEl) this._rootEl.removeEventListener('click', this._onItemClick);
      this._onOutside = this._onKeydown = this._onItemClick = null;
    },
  };
}

export function registerMenu() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('menu', () => menuData());
}
