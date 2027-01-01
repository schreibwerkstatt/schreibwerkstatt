// Ablage von überall (docs/ablage.md «Wo sie steht»): ein Panel für alle Ansichten,
// geöffnet über den Knopf neben Hilfe und Profil, ⌘/Strg+Shift+8 ohne Markierung oder
// die Palette. Steht neben der Karte eine Leiste mit freier Hälfte, ist sie deren zweiter
// Abschnitt; sind beide Hälften belegt, nimmt sie die der Ideen bzw. von
// «Abschnitt daneben» ein (`asideBehindAblage`), bis sie schliesst; neben dem Notebook-Editor steht sie ohne Leiste allein in der Spalte. Sonst
// hängt sie oben rechts. Der Platz ist aus dem Zustand abgeleitet (`ablageDock`) und
// wechselt von selbst mit ihm.
// Zu geht sie nur mit ×, Esc, Knopf, Kürzel und beim Kartenwechsel
// (`_closeOtherMainCards`), nicht beim Klick daneben und nicht beim Einfügen.
// Geometrie: layout/aside-split.css bzw. editor/ablage.css (`.ablage-hang`).

import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { exitFullscreenOnNavigation } from '../fullscreen.js';
import { watchNav } from '../app/nav-intent.js';
import { moveLayout, afterLayout } from '../app/layout-move.js';

// Boards mit Chat-Leiste: Platz → Flag der Karte. Ob der Chat offen ist: $store.shell.boardChats.
const BOARD_FLAGS = { plot: 'showPlotCard', ideen: 'showIdeenBoardCard', recherche: 'showRechercheCard' };
const BUTTON_SEL = '.header-ablage-btn';
const PANEL_SEL = '#ablage-panel';
const LIST_SEL = '#ablage-panel .ablage-scroll';
const BEHIND_SEL = { ideen: '#ideen-card', peek: '#section-peek-card', reference: '#reference-card', kontinuitaet: '#kontinuitaet-aside-card' };

// Im Vollbild liegt der Kopf dahinter: dort hängt sie am Rand des Vollbilds, falls es dafür einen Platz hat.
const _dockHost = (dock) => (dock === 'top' && document.fullscreenElement?.querySelector?.('[data-ablage-hang]'))
  || document.querySelector(`[data-ablage-dock="${dock}"]`);
const _focusInside = () => !!document.activeElement?.closest?.(PANEL_SEL);

// Root-Methoden.
export const ablagePanelMethods = {
  ablagePanelShown() {
    return this.ablagePanelOpen && !!window.Alpine.store('nav').selectedBookId
      && !this.isAdminOnly && !this.focusActive;
  },
  // Name des Kopf-Knopfs, mit der Anzahl aus seiner Plakette.
  ablageButtonLabel() {
    const n = this.$store.badges.ablage.count;
    return n ? this.tn('ablage.openTitleCount', n) : this.t('ablage.openTitle');
  },
  // Wo das Panel steht: 'notebook' | 'kapitel' | 'plot' | 'ideen' | 'recherche' (zweiter
  // Abschnitt der offenen Leiste, 'notebook' auch allein), 'top' (oben rechts), null = zu.
  ablageDock() {
    if (!this.ablagePanelShown()) return null;
    const { asidePairFits, ablageColumnFits, boardChats } = window.Alpine.store('shell');
    if (!asidePairFits) return ablageColumnFits && this.showEditorCard && !this.editorAsideOpen ? 'notebook' : 'top';
    if (this.showEditorCard) return 'notebook';
    if (this.kapitelAsideOpen) return 'kapitel';
    return Object.keys(BOARD_FLAGS).find(b => this[BOARD_FLAGS[b]] && boardChats[b]) || 'top';
  },

  // Spalte in einem Fenster, das für Seitenbaum, Text und Ablage zu schmal ist: der
  // Baum wird solange zur Schublade (app-chrome.js#sidebarIsDrawer).
  ablageTakesTree() {
    return this.ablageDock() === 'notebook' && !window.Alpine.store('shell').asidePairFits;
  },

  // `focus`: per Tastatur. Neben dem Notebook-Editor springt das Kürzel aus dem Text
  // zuerst in die offene Ablage und schliesst sie erst von dort, wie bei den Leisten.
  async toggleAblageAnywhere({ focus = false } = {}) {
    if (this.ablagePanelShown()) {
      if (focus && this.showEditorCard && !_focusInside()) focusWhenVisible(LIST_SEL);
      else this.closeAblage();
      return;
    }
    const still = watchNav(this);
    if (!await this._ensurePartial('ablage-panel') || !still()) return;
    moveLayout(() => {
      // «Kurz gross» gilt nur, solange eine Spalte offen ist.
      if (!this.editorColumnOpen) this.asideZoom = false;
      this.ablagePanelOpen = this.ablageOnTop = true;
    });
    const full = document.fullscreenElement;
    if (full && !full.contains(_dockHost(this.ablageDock()))) exitFullscreenOnNavigation();
    // Der Cursor stand in der Leiste, deren Platz sie nimmt: er fiele sonst auf <body>.
    const behind = BEHIND_SEL[this.asideBehindAblage];
    if (focus || (behind && document.activeElement?.closest?.(behind))) focusWhenVisible(LIST_SEL);
  },

  // Palette: nur hingehen, nie schliessen.
  openAblageAnywhere() {
    if (this.ablagePanelShown()) return focusWhenVisible(LIST_SEL);
    return this.toggleAblageAnywhere({ focus: true });
  },

  // Lag der Fokus im Panel, geht er in den Text zurück bzw. auf den Kopf-Knopf.
  closeAblage(event) {
    const inside = _focusInside();
    event?.preventDefault?.();
    event?.stopPropagation?.();
    moveLayout(() => { this.ablagePanelOpen = false; });
    if (!inside) return;
    if (this.showEditorCard) this.returnFromAside();
    else document.querySelector(BUTTON_SEL)?.focus({ preventScroll: true });
  },
};

// Methoden der Komponente `ablageList`.
export const ablagePanelHostMethods = {
  // x-effect am Panel.
  ablagePanelSync() {
    const dock = window.__app.ablageDock();
    this.ablageShown(!!dock);
    if (dock) afterLayout(() => this._ablagePlace());
  },
  // Umhängen nimmt dem Panel Fokus und Scrollposition: beides danach wieder setzen.
  _ablagePlace() {
    const dock = window.__app.ablageDock();
    const el = document.querySelector(PANEL_SEL);
    const host = dock && _dockHost(dock);
    if (!el || !host || el.parentElement === host) return;
    const active = el.contains(document.activeElement) ? document.activeElement : null;
    const list = el.querySelector('.ablage-scroll');
    const top = list?.scrollTop;
    host.appendChild(el);
    active?.focus({ preventScroll: true });
    if (top) list.scrollTop = top;
  },
  _ablagePanelListen(signal) {
    // Nach dem Listener aus ablage-field.js: Ziel von «Einfügen» neu bestimmen.
    document.addEventListener('focusin', () => { if (this.ablageVisible) this.ablageTargetTick++; }, { signal });
    document.addEventListener('fullscreenchange', () => this._ablagePlace(), { signal });
  },
};
