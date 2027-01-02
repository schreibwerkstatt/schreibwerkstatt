// Seitenbaum: Breite per Griff, Schublade, aus- und einblenden, Scrollbalken. Wo er steht,
// rechnet window-layout.js#treeMode aus; Optik: layout/sidebar.css.
import { trackLayout } from '../usage-layout.js';
import { bindColumnResize, storedColumnWidth } from '../column-resize.js';
import { focusWhenVisible } from '../utils/focus-when-visible.js';
import { layoutPref, setLayoutPref } from './layout-prefs.js';
import { moveLayout } from './layout-move.js';
import { trackTreeDrop } from '../aside-drop.js';
import { mirrorLayoutMq } from './layout-mq.js';
import { treeOf, topEdgeOf } from './window-layout.js';

export const sidebarMethods = {
  // ── Seitenbaum-Resize ──────────────────────────────────────────────────────
  // Handle am rechten Rand der `.layout-sidebar`; verändert `--sidebar-w`
  // auf <html>, damit Layout-Grid und Buchwahl im App-Kopf (beide über
  // `--sidebar-col`) denselben Wert sehen. Der Hauptbereich (1fr) gibt Platz,
  // eine Leiste darin behält ihre `--aside-w`. Grenzen und Default stehen nur in
  // tokens/spacing.css (`--sidebar-w-min/-max/-default`); die CSS deckelt
  // zusätzlich auf 40vw.
  _initSidebarResize() {
    const layout  = document.querySelector('.layout');
    const sidebar = document.querySelector('.layout-sidebar');
    if (!layout || !sidebar) return;
    if (sidebar.querySelector('.sidebar-resize-handle')) return;

    const handle = document.createElement('div');
    handle.className = 'sidebar-resize-handle';
    // Reaktiv: beim Aufbau der Shell gilt noch die Browser-Sprache.
    window.Alpine.effect(() => {
      handle.setAttribute('aria-label', this.t('sidebar.resizeHandle'));
      handle.dataset.tip = this.t('colResize.tip');
    });

    sidebar.appendChild(handle);
    trackTreeDrop(layout, sidebar);
    bindColumnResize(handle, {
      ...storedColumnWidth({
        field: 'sidebarWidth', minVar: '--sidebar-w-min', maxVar: '--sidebar-w-max',
        targets: () => document.querySelectorAll('.layout, .book-selector-combo'),
        measure: () => Math.round(sidebar.getBoundingClientRect().width),
      }),
      collapse: () => this.toggleSidebar(),
    });
  },

  // ── Seitenbaum als Schublade ──────────────────────────────────────────
  // Einspaltig (< 960px), bei offenem Bucheditor, neben der Ablage in einem schmalen
  // Fenster und ausgeblendet liegt der Baum nicht in seiner Spalte, sondern fährt per Knopf in der App-Leiste von links ein
  // (layout/sidebar.css, `.layout--sidebar-drawer`). Offen-Zustand in
  // `$store.shell.sidebarDrawerOpen`, die Wurzelklasse `html.sidebar-drawer-open`
  // trägt die Optik (kein Wurzel-`:has()`). Geschlossen wird bei jeder
  // Navigation (`_writeHash`, `selectPage`), per Esc, Klick auf den Hintergrund
  // und sobald die Leiste wieder eine Spalte ist.
  // 'none' | 'column' | 'hidden' (vom User) | 'drawer' (aus Platzgründen: Anheften und
  // Ausblenden haben dann keine Wirkung).
  sidebarState() { return treeOf(this); },
  // Nicht in seiner Spalte: Schublade oder ausgeblendet.
  sidebarAway() { return ['drawer', 'hidden'].includes(treeOf(this)); },
  // Klassen an `.layout`. Am Desktop bleibt der weggenommene Baum Spalte und ist daneben
  // geparkt (`--sidebar-parked`); zur Schublade umgebaut wird er erst, wenn sie aufgeht.
  // Why: der Umbau rechnet die Stile aller Zeilen neu.
  layoutClass() {
    const { shell } = this.$store;
    const away = this.sidebarAway();
    const drawer = away && (shell.narrowLayout || shell.sidebarDrawerUsed);
    return { 'layout--no-sidebar': !this.hasSidebar, 'layout--sidebar-drawer': drawer, 'layout--sidebar-parked': away && !drawer };
  },
  // Seitenbaum am Desktop aus- und einblenden (⌘/Strg+Shift+Komma, Knopf im Baum,
  // Enter auf seinem Griff; zurück auch der Streifen am Fensterrand,
  // `.sidebar-edge`). Wo er aus Platzgründen Schublade ist, öffnet und
  // schliesst dieselbe Aktion sie.
  toggleSidebar() {
    const { shell } = this.$store;
    if (this.sidebarState() === 'drawer') { this.toggleSidebarDrawer(); return; }
    const inside = !!document.activeElement?.closest?.('.layout-sidebar');
    const onToggle = !!document.activeElement?.closest?.('.sidebar-edge');
    moveLayout(() => {
      shell.sidebarHidden = !shell.sidebarHidden;
      setLayoutPref('sidebarHidden', shell.sidebarHidden);
      trackLayout(shell.sidebarHidden ? 'tree-hide' : 'tree-show');
      this.closeSidebarDrawer();
      // Der Fokus stand in der verschwundenen Spalte.
      if (shell.sidebarHidden && inside) this.$nextTick(() => document.querySelector('.sidebar-edge')?.focus({ preventScroll: true }));
    }, { tree: true });
    // Der Streifen verschwindet mit dem Einblenden: weiter im Baum.
    if (!shell.sidebarHidden && onToggle) focusWhenVisible('.layout-sidebar [role="tree"] [tabindex="0"]');
  },
  _setSidebarDrawer(open) {
    const next = !!open && this.sidebarAway();
    this.$store.shell.sidebarDrawerOpen = next;
    if (next) this.$store.shell.sidebarDrawerUsed = true;
    document.documentElement.classList.toggle('sidebar-drawer-open', next);
  },
  // Gemeinsame Oberkante der Spalten (layout/twocolumn.css), per x-effect an `.layout`.
  syncTopEdge() { document.documentElement.classList.toggle('has-top-edge', topEdgeOf(this)); },
  toggleSidebarDrawer() {
    this._setSidebarDrawer(!this.$store.shell.sidebarDrawerOpen);
  },
  closeSidebarDrawer() {
    if (this.$store.shell.sidebarDrawerOpen) this._setSidebarDrawer(false);
  },
  _initSidebarDrawer() {
    this.syncSidebarHidden();
    this.$watch('sidebarState()', () => this.closeStaleDrawer());
  },
  syncSidebarHidden() { this.$store.shell.sidebarHidden = layoutPref('sidebarHidden') === true; },
  // Steht der Baum wieder in seiner Spalte, gibt es keine Schublade mehr.
  closeStaleDrawer() {
    if (this.sidebarAway()) return;
    this.closeSidebarDrawer();
    this.$store.shell.sidebarDrawerUsed = false;
  },
  // Fensterbreiten in den Store spiegeln; was beim Kippen zu tun ist: app-view/aside.js.
  _initLayoutMq() {
    mirrorLayoutMq(this.$store.shell, { signal: this._abortCtrl?.signal, onChange: (field) => this._onLayoutMq(field) });
  },

  // Scrollbar im Seitenbaum initial unsichtbar, erscheint nur während des
  // Scrollens und fadet nach kurzer Idle-Zeit wieder aus. CSS reserviert den
  // Gutter dauerhaft (kein Layout-Shift), JS toggelt nur `.is-scrolling`.
  _initSidebarScrollFade() {
    this._bindScrollFade(document.querySelector('.layout-sidebar > #partial-sidebar > .card'));
  },
};
