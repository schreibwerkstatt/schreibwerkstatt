// Ablage von überall (docs/ablage.md «Überall: Knopf im App-Kopf»): Knopf neben
// Hilfe und Profil, ⌘/Strg+Shift+8 ohne Markierung, Palette. Hat ein Editor einen
// eigenen Platz dafür (Leiste, Panel des Bucheditors), geht sie dort auf. Auf jeder
// anderen Karte klappt sie unter dem Knopf auf und wie ein Menü wieder zu: Klick
// daneben, Esc, Kartenwechsel (`_closeOtherMainCards`), nach dem Einfügen.

import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { mountInTopLayer } from '../fullscreen.js';
import { watchNav } from '../app/nav-intent.js';

const GAP = 8;
const BUTTON_SEL = '.header-ablage-btn';

// Root-Methoden.
export const ablagePanelMethods = {
  // Zeigt ein Editor die Ablage gerade an seinem eigenen Platz?
  ablageEmbeddedOpen() {
    if (this.showEditorCard && this.showAblageCard && !this.focusActive) return true;
    return !!(this.showBookEditorCard && window.__bookEditorCard?.ablageOpen);
  },
  ablagePanelShown() {
    return this.ablagePanelOpen && !!window.Alpine.store('nav').selectedBookId
      && !this.isAdminOnly && !this.focusActive && !this.ablageEmbeddedOpen();
  },
  ablageAnyOpen() {
    return this.ablageEmbeddedOpen() || this.ablagePanelShown();
  },

  async toggleAblageAnywhere({ focus = false } = {}) {
    if (this.ablagePanelShown()) { this.ablagePanelOpen = false; return; }
    if (this.showBookEditorCard && window.__bookEditorCard) { window.__bookEditorCard.toggleAblagePanel(); return; }
    if (this.canOpenPageAside('ablage')) return this.toggleAblageCard();
    const still = watchNav(this);
    if (!await this._ensurePartial('ablage-panel') || !still()) return;
    this.ablagePanelOpen = true;
    if (focus) focusWhenVisible('#ablage-panel .ablage-scroll');
  },

  // Palette: nur hingehen, nie schliessen.
  openAblageAnywhere() {
    if (this.canOpenPageAside('ablage')) return this.openPageAsideFromKeyboard('ablage', { fromPalette: true });
    if (!this.ablageAnyOpen()) return this.toggleAblageAnywhere({ focus: true });
  },
};

// Methoden der Komponente `ablageList` mit host 'header'.
export const ablagePanelHostMethods = {
  // x-effect am Panel.
  ablagePanelSync() {
    const shown = window.__app.ablagePanelShown();
    this.ablageShown(shown);
    if (shown) requestAnimationFrame(() => this._ablagePlace());
  },
  _ablagePlace() {
    const el = document.getElementById('ablage-panel');
    if (!el || !this.ablageVisible) return;
    mountInTopLayer(el);
    const head = document.querySelector('.site-header-row')?.getBoundingClientRect().bottom ?? 0;
    el.style.setProperty('--ablage-panel-top', `${Math.max(GAP, head + GAP)}px`);
  },
  _ablagePanelListen(signal) {
    // Nach dem Listener aus ablage-field.js: Ziel von «Einfügen» neu bestimmen.
    document.addEventListener('focusin', () => { if (this.ablageVisible) this.ablageTargetTick++; }, { signal });
    window.addEventListener('resize', () => this._ablagePlace(), { signal });
    document.addEventListener('fullscreenchange', () => this._ablagePlace(), { signal });
  },
  // Klick daneben (über $editOutside: Aktionsmenü, Buchauswahl und Rückfrage zählen
  // nicht dazu). Der Kopf-Knopf schaltet selbst.
  ablagePanelOutside(target) {
    if (!target.closest?.(BUTTON_SEL)) window.__app.ablagePanelOpen = false;
  },
  ablagePanelClose() {
    window.__app.ablagePanelOpen = false;
    document.querySelector(BUTTON_SEL)?.focus({ preventScroll: true });
  },
};
