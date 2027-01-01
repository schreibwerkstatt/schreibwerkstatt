// Bereiche der Oberfläche per Tastatur:
//   F6 / Shift+F6          — reihum: Seitenbaum → Hauptbereich → Leiste(n)
//   ⌘/Strg+Shift+Komma     — Seitenbaum aus- und einblenden (app-chrome.js)
//
// Nur wo es mehr als einen Bereich gibt: sonst behält der Browser F6 (Adresszeile).
// Nicht im Focus-Editor und nicht hinter einem offenen Dialog.
// Ausgewertet wird `event.code`: Shift+Komma ergibt je nach Layout «;» oder «<».
import { trackLayout } from '../usage-layout.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';

const ASIDE = '.aside-split--on .aside-split-aside, #ablage-panel';
// Wohin der Fokus in einer Leiste geht: Eingabefeld, sonst Reiter, sonst der Verlauf.
const ASIDE_TARGETS = ['.chat-input:not(:disabled), .ideen-input:not(:disabled)', '.tabs-btn[aria-selected="true"]', '.aside-split-scroll[tabindex], .section-peek__body', 'button, a[href]'];

/** Nächster Bereich im Kreis. `current` -1 (Fokus nirgends) zählt als Hauptbereich `main`. */
export function nextPane(count, current, delta, main = 0) {
  const from = current < 0 ? main : current;
  return (from + delta + count) % count;
}

const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const firstShown = (root, selectors) => {
  for (const sel of selectors) {
    const el = [...root.querySelectorAll(sel)].find(shown);
    if (el) return el;
  }
  return null;
};

export const paneHotkeyMethods = {
  // Sichtbare Bereiche von links nach rechts, übereinander liegende von oben nach unten.
  _panes() {
    const sidebar = document.querySelector('.layout-sidebar');
    const asides = [...document.querySelectorAll(ASIDE)].filter(shown)
      .map(el => ({ el, top: el.getBoundingClientRect().top }))
      .sort((a, b) => a.top - b.top)
      .map(({ el }) => ({ el, focus: () => (firstShown(el, ASIDE_TARGETS))?.focus() }));
    return [
      ...(shown(sidebar) ? [{ el: sidebar, focus: () => firstShown(sidebar, ['[role="tree"] [tabindex="0"]', 'input', 'button'])?.focus() }] : []),
      { el: document.getElementById('main-content'), main: true, focus: () => this._focusMainPane() },
      ...asides,
    ];
  },

  // Im Bearbeiten-Modus zurück an die Textstelle, sonst auf den Bereich selbst.
  _focusMainPane() {
    if (this.editMode && document.querySelector(NORMAL_SELECTOR)) { this.returnFromAside(); return; }
    document.getElementById('main-content')?.focus({ preventScroll: true });
  },

  handlePaneHotkey(event) {
    if (event.defaultPrevented || event.altKey || event.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    const cycle = event.key === 'F6' && !mod;
    const tree = mod && event.shiftKey && event.code === 'Comma';
    if ((!cycle && !tree) || this.focusActive || document.querySelector('dialog[open]')) return;
    if (tree) {
      if (!this.hasSidebar) return;
      event.preventDefault();
      if (!event.repeat) this.toggleSidebar();
      return;
    }
    const panes = this._panes();
    if (panes.length < 2) return;
    event.preventDefault();
    if (event.repeat) return;
    const active = document.activeElement;
    const main = panes.findIndex(p => p.main);
    // Die Leisten liegen im Hauptbereich: zuerst sie prüfen.
    let current = panes.findIndex(p => !p.main && p.el.contains(active));
    if (current < 0) current = main;
    trackLayout('pane-cycle');
    panes[nextPane(panes.length, current, event.shiftKey ? -1 : 1, main)].focus();
  },
};
