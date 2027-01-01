// App-Chrome: Theme-Umschaltung, Logout, Sidebar-Resize und Confirm-Dialog.
// UI-Bereiche, die ausserhalb der normalen Buch-/Seiten-Flows leben und keine
// Querabhängigkeiten zu Job-Queue oder Hash-Router haben.
import { trackLayout } from '../usage-layout.js';
import { bindScrollFade } from '../scroll-fade.js';
import { lsGet, lsSet, lsRemove } from '../safe-storage.js';
import { bindColumnResize } from '../column-resize.js';
import { persistPref } from './pending-prefs.js';
import { moveLayout } from './layout-move.js';
import { focusPanelInput } from '../utils/focus-when-visible.js';

// Einspaltiges Layout (Sidebar wird Schublade) — gleiche Schwelle wie die
// `max-width: 959.98px`-Regeln in layout/twocolumn.css.
const NARROW_LAYOUT_MQ = '(max-width: 959.98px)';

export const appChromeMethods = {
  // ── Theme (Hell/Dunkel/Auto) ─────────────────────────────────────────────
  // Anwenden (data-theme + <meta name="theme-color">) liegt in theme-init.js
  // (`window.__applyTheme`), damit Boot und Umschaltung dieselbe Stelle nutzen.
  _applyTheme() {
    window.__applyTheme(this.$store.shell.themePref);
  },
  setTheme(pref) {
    if (pref !== 'auto' && pref !== 'light' && pref !== 'dark') return;
    if (this.$store.shell.themePref === pref) return;
    this.$store.shell.themePref = pref;
    try { lsSet('theme', this.$store.shell.themePref); } catch (e) {}
    this._applyTheme();
    // Scheitert der PATCH, bleibt der Wert ausstehend und gewinnt beim nächsten
    // Boot gegen den Serverwert (pending-prefs.js).
    persistPref(this.$store.session.currentUser?.email, 'theme', pref)
      .then(ok => { if (!ok) console.warn('[theme] Persist fehlgeschlagen, später erneut'); });
  },
  // Logout: SW-Caches dropen, bevor der Browser zum Login redirected. Sonst
  // liefert die SWR-Strategie nach Re-Login kurz noch /api/* + /config des
  // alten Users, bis Eviction greift.
  async logout(ev) {
    const sw = navigator.serviceWorker;
    if (!sw?.controller) return; // kein SW aktiv → normales Anker-Verhalten
    ev.preventDefault();
    const ctrl = sw.controller;
    const done = new Promise(resolve => {
      const onMsg = (e) => {
        if (e.data?.type === 'auth-logout-done') {
          sw.removeEventListener('message', onMsg);
          resolve();
        }
      };
      sw.addEventListener('message', onMsg);
      setTimeout(() => { sw.removeEventListener('message', onMsg); resolve(); }, 1500);
    });
    ctrl.postMessage({ type: 'auth-logout' });
    await done;
    location.href = '/auth/logout';
  },
  // Update-Banner ("Neu laden"). Delegiert an den selbstheilenden Handler aus
  // der SW-Registrierung (app.js#registerServiceWorker), der den wartenden SW
  // via 'skip-waiting' aktiviert bzw. — wenn keiner existiert und der Build-
  // Mismatch bestehen bleibt — hart heilt (Shell-Caches + SW-Registrierung
  // wegwerfen, neu laden), damit der User nicht im Banner-Loop hängenbleibt.
  // Fallback (SW nicht unterstützt / nicht registriert): harter Reload.
  applyUpdate() {
    if (window.__applyUpdate) { window.__applyUpdate({ interactive: true }); return; }
    setTimeout(() => location.reload(), 2000);
  },
  // ── Sidebar-Resize ──────────────────────────────────────────────────────
  // Handle am rechten Rand der `.layout-sidebar`; verändert `--sidebar-w`
  // auf <html>, damit Layout-Grid und Buchwahl im App-Kopf (beide über
  // `--sidebar-col`) denselben Wert sehen. Die Hauptspalte (1fr) gibt Platz,
  // eine Leiste darin behält ihre `--aside-w`. Grenzen und Default stehen nur in
  // tokens/spacing.css (`--sidebar-w-min/-max/-default`); die CSS deckelt
  // zusätzlich auf 40vw.
  // Nach jedem Setzen wird die tatsächlich gerenderte Breite zurückgeschrieben —
  // sonst liefe der Wert beim Ziehen über den 40vw-Deckel hinaus, und der Rückweg
  // hätte eine tote Zone.
  _initSidebarResize() {
    const layout  = document.querySelector('.layout');
    const sidebar = document.querySelector('.layout-sidebar');
    if (!layout || !sidebar) return;
    if (sidebar.querySelector('.sidebar-resize-handle')) return;

    const token = (name) => parseFloat(getComputedStyle(layout).getPropertyValue(name));
    const MIN = token('--sidebar-w-min');
    const MAX = token('--sidebar-w-max');

    const handle = document.createElement('div');
    handle.className = 'sidebar-resize-handle';
    // Reaktiv: beim Aufbau der Shell gilt noch die Browser-Sprache.
    window.Alpine.effect(() => {
      handle.setAttribute('aria-label', this.t('sidebar.resizeHandle'));
      handle.dataset.tip = this.t('colResize.tip');
    });

    const root = document.documentElement;
    const rendered = () => Math.round(sidebar.getBoundingClientRect().width);
    const set = (w) => root.style.setProperty('--sidebar-w', Math.max(MIN, Math.min(MAX, Math.round(w))) + 'px');
    sidebar.appendChild(handle);
    // Nur bei einer Bewegung des Users: der gespeicherte Wert beim Boot bleibt
    // stehen, auch wenn das Fenster gerade schmaler ist — beim Verbreitern
    // kehrt die gewählte Breite zurück.
    const saved = parseInt(lsGet('sidebar-width'), 10);
    if (Number.isFinite(saved)) set(saved);

    bindColumnResize(handle, {
      min: MIN,
      max: MAX,
      measure: rendered,
      apply: (w) => {
        set(w);
        const actual = rendered();
        // Unsichtbare Sidebar (Mobile, x-show) misst 0 — dann nichts zurückschreiben.
        if (actual > 0) root.style.setProperty('--sidebar-w', actual + 'px');
      },
      persist: () => {
        const cur = parseInt(root.style.getPropertyValue('--sidebar-w'), 10);
        if (Number.isFinite(cur)) lsSet('sidebar-width', String(cur));
      },
      collapse: () => this.toggleSidebar(),
      reset: () => {
        root.style.removeProperty('--sidebar-w');
        lsRemove('sidebar-width');
      },
    });
  },

  // ── Seitenleiste als Schublade ──────────────────────────────────────────
  // Einspaltig (< 960px), bei offenem Bucheditor und ausgeblendet liegt der Baum nicht in
  // seiner Spalte, sondern fährt per Knopf in der App-Leiste von links ein
  // (layout/twocolumn.css, `.layout--sidebar-drawer`). Offen-Zustand in
  // `$store.shell.sidebarDrawerOpen`, die Wurzelklasse `html.sidebar-drawer-open`
  // trägt die Optik (kein Wurzel-`:has()`). Geschlossen wird bei jeder
  // Navigation (`_writeHash`, `selectPage`), per Esc, Klick auf den Hintergrund
  // und sobald die Leiste wieder eine Spalte ist.
  sidebarIsDrawer() {
    return this.$store.shell.narrowLayout || !!this.showBookEditorCard || this.$store.shell.sidebarHidden;
  },
  // Seitenbaum am Desktop aus- und einblenden (⌘/Strg+Shift+Komma, Knopf im Baum,
  // Enter auf seinem Griff). Ausgeblendet kommt er als Schublade, bis man ihn
  // wieder anheftet. Wo er ohnehin Schublade ist, öffnet und schliesst das Kürzel sie.
  toggleSidebar() {
    const { shell } = this.$store;
    if (shell.narrowLayout || this.showBookEditorCard) { this.toggleSidebarDrawer(); return; }
    const inside = !!document.activeElement?.closest?.('.layout-sidebar');
    moveLayout(() => {
      shell.sidebarHidden = !shell.sidebarHidden;
      if (shell.sidebarHidden) lsSet('sidebar-hidden', '1'); else lsRemove('sidebar-hidden');
      trackLayout(shell.sidebarHidden ? 'tree-hide' : 'tree-show');
      this.closeSidebarDrawer();
      // Der Fokus stand in der verschwundenen Spalte.
      if (shell.sidebarHidden && inside) this.$nextTick(() => document.querySelector('.sidebar-drawer-toggle')?.focus({ preventScroll: true }));
    });
  },
  _setSidebarDrawer(open) {
    const next = !!open && this.sidebarIsDrawer();
    this.$store.shell.sidebarDrawerOpen = next;
    document.documentElement.classList.toggle('sidebar-drawer-open', next);
  },
  // Gemeinsame Oberkante der Spalten (layout/twocolumn.css), per x-effect an `.layout`.
  syncTopEdge() {
    const on = this.hasSidebar && !this.$store.shell.narrowLayout && !this.showBookEditorCard;
    document.documentElement.classList.toggle('has-top-edge', !!on);
  },
  toggleSidebarDrawer() {
    const { shell } = this.$store;
    if (!shell.sidebarDrawerOpen && shell.sidebarHidden && !shell.narrowLayout && !this.showBookEditorCard) trackLayout('tree-peek');
    this._setSidebarDrawer(!this.$store.shell.sidebarDrawerOpen);
  },
  closeSidebarDrawer() {
    if (this.$store.shell.sidebarDrawerOpen) this._setSidebarDrawer(false);
  },
  _initSidebarDrawer() {
    this.$store.shell.sidebarHidden = lsGet('sidebar-hidden') === '1';
    const mq = window.matchMedia(NARROW_LAYOUT_MQ);
    const sync = () => {
      this.$store.shell.narrowLayout = mq.matches;
      if (!this.sidebarIsDrawer()) this.closeSidebarDrawer();
    };
    sync();
    mq.addEventListener('change', sync, { signal: this._abortCtrl?.signal });
    this.$watch('showBookEditorCard', () => { if (!this.sidebarIsDrawer()) this.closeSidebarDrawer(); });
  },


  // Scrollbar im Sidebar-Tree initial unsichtbar, erscheint nur während des
  // Scrollens und fadet nach kurzer Idle-Zeit wieder aus. CSS reserviert den
  // Gutter dauerhaft (kein Layout-Shift), JS toggelt nur `.is-scrolling`.
  _initSidebarScrollFade() {
    this._bindScrollFade(document.querySelector('.layout-sidebar > #partial-sidebar > .card'));
  },

  // Dünner Wrapper um die geteilte scroll-fade.js#bindScrollFade — als Methode am
  // Root verfügbar für Sub-Komponenten (z.B. Bucheditor-Inhaltsverzeichnis).
  _bindScrollFade(el, opts) {
    bindScrollFade(el, opts);
  },

  _avatarInitials() {
    const src = (this.$store.session.currentUser && (this.$store.session.currentUser.name || this.$store.session.currentUser.email)) || '';
    if (!src) return '·';
    const local = src.split('@')[0];
    // Erstes alphanumerisches Zeichen pro Wort — ignoriert Klammern/Satzzeichen
    // (sonst ergab z.B. „Dev (lokal)" das Initial „D(" statt „DL").
    const inits = local.split(/[\s._-]+/)
      .map(w => (w.match(/[\p{L}\p{N}]/u) || [''])[0])
      .filter(Boolean);
    if (inits.length >= 2) return (inits[0] + inits[1]).toUpperCase();
    const alnum = local.match(/[\p{L}\p{N}]/gu) || [];
    return (alnum.slice(0, 2).join('') || inits[0] || '·').toUpperCase();
  },

  // Confirm-Dialog via natives HTMLDialogElement.
  // Native showModal() gibt Focus-Trap, Inert-Hintergrund und ESC-Routing
  // (cancel-Event) gratis. Wichtig: window.confirm() reisst Chrome auf macOS
  // aus dem nativen Vollbild-Space; <dialog> ist DOM (kein OS-Modal) und
  // verursacht den Bug nicht.
  // Ergebnis: true = Bestätigen, false = Abbrechen-Knopf, null = Esc/Klick
  // daneben. Trägt der Abbrechen-Knopf selbst eine Aktion («Verwerfen»), muss
  // der Aufrufer null davon unterscheiden.
  // Verwendung:
  //   if (!await this.appConfirm({ message, confirmLabel?, cancelLabel?, danger? })) return;
  appConfirm({ message, confirmLabel, cancelLabel, danger = false } = {}) {
    if (this._confirmDialogResolve) {
      // null = nicht entschieden (wie Esc), nicht der Abbrechen-Knopf: der trägt
      // je nach Rückfrage «Verwerfen».
      try { this._confirmDialogResolve(null); } catch {}
    }
    this.confirmDialogInput = false;
    this.confirmDialogInputValue = '';
    this.confirmDialogInputPlaceholder = '';
    this.confirmDialogMessage = message || '';
    this.confirmDialogConfirmLabel = confirmLabel || this.t('common.confirm');
    // `??`: appAlert übergibt bewusst '' → Cancel-Knopf aus (x-show).
    this.confirmDialogCancelLabel = cancelLabel ?? this.t('common.cancel');
    this.confirmDialogDanger = !!danger;
    return this._openConfirmDialog(false);
  },

  // Prompt-Variante: zeigt Textfeld im Modal, liefert getrimmten String oder
  // null (Cancel/leer). Mit `allowEmpty: true` liefert leer bestätigt '' —
  // für optionale Eingaben, bei denen Abbrechen etwas anderes heisst. Nutzung:
  //   const name = await this.appPrompt({ message, placeholder?, defaultValue? });
  //   if (!name) return;
  appPrompt({ message, placeholder, defaultValue, confirmLabel, cancelLabel, allowEmpty = false } = {}) {
    if (this._confirmDialogResolve) {
      try { this._confirmDialogResolve(null); } catch {}
    }
    this.confirmDialogInput = true;
    this.confirmDialogInputValue = defaultValue || '';
    this.confirmDialogInputPlaceholder = placeholder || '';
    this.confirmDialogMessage = message || '';
    this.confirmDialogConfirmLabel = confirmLabel || this.t('common.confirm');
    this.confirmDialogCancelLabel = cancelLabel || this.t('common.cancel');
    this.confirmDialogDanger = false;
    this.confirmDialogAllowEmpty = !!allowEmpty;
    return this._openConfirmDialog(true);
  },

  _openConfirmDialog(isInput) {
    const dlg = this.$refs.confirmDialog;
    if (!dlg) return Promise.resolve(isInput ? null : false);
    if (!dlg.open) dlg.showModal();
    // Wie bei den Panels: erst fokussieren, wenn das Feld sichtbar ist und der Fokus
    // auch sitzt — showModal/x-show und ein nachfolgender Fokus-Ruecksprung des
    // aufrufenden Menues koennen den ersten Versuch im selben Frame ueberholen.
    this.$nextTick(() => focusPanelInput(() => {
      if (!dlg.open) return null;
      return isInput ? this.$refs.confirmDialogInput : this.$refs.confirmDialogConfirmBtn;
    }, { select: isInput }));
    return new Promise(resolve => { this._confirmDialogResolve = resolve; });
  },

  // Offene Rückfrage als «nicht entschieden» (null, wie Esc) schliessen.
  _dismissConfirmDialog() {
    if (this._confirmDialogResolve) this._resolveConfirmDialog(null);
  },

  _resolveConfirmDialog(value) {
    const r = this._confirmDialogResolve;
    const wasInput = this.confirmDialogInput;
    const inputVal = (this.confirmDialogInputValue || '').trim();
    const allowEmpty = this.confirmDialogAllowEmpty;
    this._confirmDialogResolve = null;
    this.confirmDialogAllowEmpty = false;
    const dlg = this.$refs?.confirmDialog;
    if (dlg && dlg.open) dlg.close();
    this.confirmDialogInput = false;
    this.confirmDialogInputValue = '';
    this.confirmDialogInputPlaceholder = '';
    if (!r) return;
    if (wasInput) r(value ? (inputVal || (allowEmpty ? '' : null)) : null);
    else r(value);
  },

  // Alert-Variante: nur OK-Button, immer truthy. Nutzt dieselbe Modal-DOM,
  // setzt Cancel-Label leer → Cancel-Button wird via x-show ausgeblendet.
  appAlert({ message, confirmLabel } = {}) {
    return this.appConfirm({
      message,
      confirmLabel: confirmLabel || this.t('common.confirm'),
      cancelLabel: '',
    });
  },
};
