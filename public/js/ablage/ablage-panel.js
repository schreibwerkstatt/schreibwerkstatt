// Ablage von überall (docs/ablage.md «Überall: Knopf im App-Kopf»): Knopf neben
// Hilfe und Profil, ⌘/Strg+Shift+8 ohne Markierung, Palette. Es ist immer nur EINE
// Ablage offen: hat der Editor einen freien eigenen Platz dafür (Leiste, Panel des
// Bucheditors), geht sie dort auf, sonst als schwebendes Panel.
//
// Das Panel bleibt offen, bis man es schliesst: wer zwischen Chat und Ablage hin-
// und herkopiert, klickt ständig daneben.

import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { mountInTopLayer } from '../fullscreen.js';
import { layoutWidth } from '../viewport-band.js';

const GAP = 8;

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
    // Leiste frei oder schon mit der Ablage belegt; steht dort der Chat, bleibt er.
    if (this.canOpenPageAside('ablage') && (!this.asideSlot || this.showAblageCard)) return this.toggleAblageCard();
    if (!await this._ensurePartial('ablage-panel')) return;
    this.ablagePanelOpen = true;
    if (focus) focusWhenVisible('#ablage-panel .ablage-scroll');
  },

  // Palette: nur hingehen, nie schliessen.
  openAblageAnywhere() {
    if (this.canOpenPageAside('ablage')) return this.openPageAsideFromKeyboard('ablage', { fromPalette: true });
    if (!this.ablageAnyOpen()) return this.toggleAblageAnywhere({ focus: true });
  },
};

/** Abstand des Panels vom rechten Rand: links neben einer stehenden Leiste (Chat),
 *  damit deren Verlauf und Eingabefeld frei bleiben; ohne Platz dort am Rand. */
export function panelRight(viewW, panelW, asideLeft) {
  const beside = asideLeft != null && asideLeft > viewW / 2 && asideLeft - panelW - 2 * GAP >= 0;
  return beside ? viewW - asideLeft + GAP : GAP;
}

function _asideLeft() {
  const el = [...document.querySelectorAll('.aside-split--on .aside-split-aside')].find((a) => a.getClientRects().length);
  return el ? el.getBoundingClientRect().left : null;
}

// Methoden der Komponente `ablageList` mit host 'header'.
export const ablagePanelHostMethods = {
  // x-effect am Panel: öffnet ein Editor seine eigene Ablage, weicht das Panel.
  ablagePanelSync() {
    const app = window.__app;
    if (app.ablagePanelOpen && app.ablageEmbeddedOpen()) app.ablagePanelOpen = false;
    const shown = app.ablagePanelShown();
    this.ablageShown(shown);
    if (shown) requestAnimationFrame(() => this._ablagePlace({ top: true }));
  },
  _ablagePlace({ top = false } = {}) {
    const el = document.getElementById('ablage-panel');
    if (!el || !this.ablageVisible) return;
    mountInTopLayer(el);
    el.style.setProperty('--ablage-panel-right', `${panelRight(layoutWidth(), el.offsetWidth, _asideLeft())}px`);
    if (top) {
      const head = document.querySelector('.site-header-row')?.getBoundingClientRect().bottom ?? 0;
      el.style.setProperty('--ablage-panel-top', `${Math.max(GAP, head + GAP)}px`);
    }
  },
  _ablagePanelListen(signal) {
    // Nach dem Listener aus ablage-field.js: Ziel von «Einfügen» neu bestimmen.
    document.addEventListener('focusin', () => {
      if (!this.ablageVisible) return;
      this.ablageTargetTick++;
      this._ablagePlace();
    }, { signal });
    window.addEventListener('resize', () => this._ablagePlace({ top: true }), { signal });
    document.addEventListener('fullscreenchange', () => this._ablagePlace({ top: true }), { signal });
  },
  ablagePanelClose() {
    window.__app.ablagePanelOpen = false;
    document.querySelector('.header-ablage-btn')?.focus({ preventScroll: true });
  },
};
