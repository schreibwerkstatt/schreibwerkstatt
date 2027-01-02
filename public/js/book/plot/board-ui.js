// Plot-Werkstatt: Ansichts-Werkzeuge des Boards — Dichte-Modus, einklappbare
// Akte und Stränge, Leer-Zustand-Einstieg, Tastatur-Bedienung der beiden teleportierten
// Menüs (Strang-Aktionen, Fundstellen) und der Archiv-Hinweis beim Öffnen eines
// Brainstorm-Laufs. Reine Anzeige-Achsen: nichts hier schreibt auf den Server.

import { lsGetJSON, lsSetJSON } from '../../safe-storage.js';
import { getUserPref, setUserPref } from '../../local-prefs.js';
import { scrollToWhenReady } from '../../utils/scroll-when-ready.js';
import { syncFilterUsage } from '../../filter-usage.js';

// Dichte: 'normal' (Beschreibung auf drei Zeilen gekappt) | 'compact' (nur die
// Kopfzeile der Beat-Karte). Per User persistiert wie plotHideImBuch — eine
// Arbeitsgewohnheit über alle Bücher, kein buch-skopierter Filter.
const DENSITY_PREF_KEY = 'plotDensity';
const DENSITIES = ['normal', 'compact'];

// Eingeklappte Akte und Stränge: pro Buch + User, Schlüssel nach dem Muster der übrigen
// Buch-Prefs (`sw:<bereich>:<email>:<bookId>`), damit storage-sweep.js sie mit
// dem Buch abräumt.
const COLLAPSED_ACTS_AREA = 'plotActsCollapsed';
const COLLAPSED_THREADS_AREA = 'plotThreadsCollapsed';
// Schlüssel der „ohne Strang"-Zeile (thread_id NULL).
const threadKey = (threadId) => (threadId == null ? 'none' : String(threadId));

export function plotBoardUiState() {
  return {
    plotDensity: 'normal',
    // { [actId]: true } — eingeklappte Akt-Spalten des aktuellen Buchs.
    collapsedActs: {},
    // { [threadId|'none']: true } — eingeklappte Strang-Zeilen des Grids.
    collapsedThreads: {},
    // Trigger des zuletzt geöffneten Menüs (Fokus-Rückgabe bei Esc).
    _menuTriggerEl: null,
  };
}

export const boardUiMethods = {
  // Aus plot-card.js#init: Prefs lesen + Buchwechsel beobachten.
  _initPlotBoardUi() {
    const email = Alpine.store('session').currentUser?.email;
    const d = getUserPref(email, DENSITY_PREF_KEY, 'normal');
    this.plotDensity = DENSITIES.includes(d) ? d : 'normal';
    this._loadCollapsed();
    this.$watch(() => Alpine.store('nav').selectedBookId, () => this._loadCollapsed());
    // Ein anderer Prüflauf bringt andere Befund-Typen mit — der Typ-Filter des
    // alten Laufs liesse die Liste sonst womöglich leer erscheinen.
    this.$watch('consistencyResult', () => { this.konfliktTypFilter = ''; syncFilterUsage('plotFilters'); });
  },

  // ── Dichte ───────────────────────────────────────────────────────────────
  setPlotDensity(compact) {
    this.plotDensity = compact ? 'compact' : 'normal';
    setUserPref(Alpine.store('session').currentUser?.email, DENSITY_PREF_KEY, this.plotDensity);
  },

  // Ansichts-Menü der Filterleiste (view-menu.html, Vertrag in view-menu.js):
  // Archiv nur, solange es archivierte Akte gibt (sonst wirkt der Haken nicht) oder
  // er eingeschaltet ist (sonst bliebe der nächste archivierte Akt ohne Ausweg stehen);
  // die Beat-Schalter nur, solange es Beats gibt.
  viewMenuSpec() {
    const t = (k, p) => window.__app.t(k, p);
    const items = [];
    if (this.archivedActCount() > 0 || this.plotShowArchived) {
      items.push({ kind: 'toggle', key: 'archived', on: this.plotShowArchived,
        label: t('plot.archive.show', { n: this.archivedActCount() }),
        toggle: () => { this.plotShowArchived = !this.plotShowArchived; } });
    }
    if (this.beats.length > 0) {
      items.push({ kind: 'toggle', key: 'hideImBuch', on: this.plotHideImBuch,
        label: t('plot.filter.hideImBuch'),
        toggle: () => { this.plotHideImBuch = !this.plotHideImBuch; } });
      items.push({ kind: 'toggle', key: 'hideVerworfen', on: this.plotHideVerworfen,
        label: t('plot.filter.hideVerworfen'),
        toggle: () => { this.plotHideVerworfen = !this.plotHideVerworfen; } });
      items.push({ kind: 'toggle', key: 'density', on: this.plotDensity === 'compact',
        label: t('plot.density.compact'),
        toggle: () => this.setPlotDensity(this.plotDensity !== 'compact') });
    }
    return { tip: t('plot.view.tip'), items };
  },

  // ── Akte und Stränge einklappen ──────────────────────────────────────────────────────
  _collapsedKey(area) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return null;
    return `sw:${area}:${Alpine.store('session').currentUser?.email || ''}:${bookId}`;
  },

  _loadCollapsed() {
    const read = (area) => {
      const key = this._collapsedKey(area);
      const ids = key ? lsGetJSON(key, []) : [];
      const map = {};
      for (const id of Array.isArray(ids) ? ids : []) map[id] = true;
      return map;
    };
    this.collapsedActs = read(COLLAPSED_ACTS_AREA);
    this.collapsedThreads = read(COLLAPSED_THREADS_AREA);
  },

  isActCollapsed(actId) { return !!this.collapsedActs[actId]; },

  // Akt-Spalte sichtbar machen: aufklappen, ein archivierter Akt holt das Archiv
  // ein. Mit `scroll` danach in den Blick (Plot-Chat: «Im Board zeigen»).
  _revealAct(actId, { scroll = false } = {}) {
    const act = this.acts.find(a => a.id === actId);
    if (act?.archiviert && !this.plotShowArchived) this.plotShowArchived = true;
    if (this.isActCollapsed(actId)) this.toggleActCollapsed(actId);
    if (scroll) {
      this.$nextTick(() => scrollToWhenReady(
        () => this._plotRoot()?.querySelector(`[data-act-id="${actId}"]`), { block: 'nearest' }));
    }
  },

  // Verbirgt die aktuelle Ansicht den Akt bzw. Beat (Archiv, Einklappen, Filter,
  // Verworfen-Faltung des flachen Boards)? Gegenstück zu _revealAct/_revealBeat.
  _actHiddenInView(actId) {
    const act = this.acts.find(a => a.id === actId);
    return !!act && (!this._actVisible(act) || this.isActCollapsed(actId));
  },

  _beatHiddenInView(beat) {
    if (!beat) return false;
    if (this._actHiddenInView(beat.act_id)) return true;
    if (this.threads.length && this.isThreadCollapsed(beat.thread_id)) return true;
    if (this.plotFilterActive() && !this._beatMatchesFilter(beat)) return true;
    return !!beat.verworfen && !this.threads.length
      && !this.verworfenOpen[beat.act_id] && this.plotFilters.status !== 'verworfen';
  },

  // ── Beat von aussen ansteuern ────────────────────────────────────────────
  // Einziger Weg, einen Beat aus einer Stelle ausserhalb seiner Karte zu öffnen
  // (Deep-Link #book/X/plot/<beatId>, Beziehungs-Chip):
  // erst sichtbar machen (_revealBeat: Filter ab, Akt/Strang auf, Archiv/Verworfene
  // ein, scrollen), dann mit `edit` den Bearbeiten-Modus öffnen. Lässt sich die
  // Karte trotzdem nicht zeigen (Akt fehlt im Board), bleibt kein offener Edit
  // und kein Permalink auf einen unsichtbaren Beat stehen.
  async openBeatFromOutside(beat, { edit = true } = {}) {
    if (!beat) return false;
    if (edit && !(await this.startEditBeat(beat))) return false;
    this._revealBeat(beat);
    this.$nextTick(() => {
      if (typeof document === 'undefined' || this._visibleBeatEl(beat.id)) return;
      // Karte selbst (noch) nicht sichtbar (öffnet gerade): dann ist das kein Befund.
      if (!document.querySelector('.card--plot')?.getClientRects().length) return;
      if (this.editingBeatId === beat.id) this.cancelEditBeat();
      const nav = window.Alpine?.store('nav');
      if (nav && String(nav.plotBeatId) === String(beat.id)) nav.plotBeatId = null;
      window.__app?._hashEntryGone?.('plot', beat.id, { notify: false });
    });
    return true;
  },

  // Variante per ID (Beziehungs-Chips kennen nur die Ziel-ID).
  revealBeatById(id, { edit = false } = {}) {
    const beat = (this.beats || []).find(b => b.id === id);
    return this.openBeatFromOutside(beat, { edit });
  },

  toggleActCollapsed(actId) {
    const next = { ...this.collapsedActs };
    if (next[actId]) delete next[actId]; else next[actId] = true;
    this.collapsedActs = next;
    const key = this._collapsedKey(COLLAPSED_ACTS_AREA);
    if (key) lsSetJSON(key, Object.keys(next).map(Number));
  },

  // Strang-Zeile des Grids; null = „ohne Strang". Eingeklappt zeigt jede Zelle nur
  // ihre Beat-Zahl; ein strang-eigener Akt-Kopf geht mit. Rein CSS (tools.css): die
  // Zellen bleiben im DOM, SortableJS muss nicht neu binden.
  isThreadCollapsed(threadId) { return !!this.collapsedThreads?.[threadKey(threadId)]; },

  toggleThreadCollapsed(threadId) {
    const k = threadKey(threadId);
    const next = { ...this.collapsedThreads };
    if (next[k]) delete next[k]; else next[k] = true;
    this.collapsedThreads = next;
    const key = this._collapsedKey(COLLAPSED_THREADS_AREA);
    if (key) lsSetJSON(key, Object.keys(next));
  },

  // Strang-Zeile aufklappen, mit `scroll` danach in den Blick holen.
  _revealThread(threadId, { scroll = false } = {}) {
    if (this.isThreadCollapsed(threadId)) this.toggleThreadCollapsed(threadId);
    if (scroll) {
      this.$nextTick(() => scrollToWhenReady(
        () => this._plotRoot()?.querySelector(`[data-plot-cell][data-thread-id="${threadId}"]`), { block: 'nearest' }));
    }
  },

  // ── Leer-Zustand: ersten Akt anlegen ─────────────────────────────────────
  // Das Eingabefeld sitzt im Board-Reiter, im flachen Board wie im Raster unter
  // demselben Schlüssel (geteilter Akt).
  startFirstAct() {
    this.setPlotView('board');
    this.startAddAct(null);
  },

  // ── Brainstorm-Lauf eines archivierten Akts ──────────────────────────────
  // Im Archiv wird nicht geplant (kein Vorschlags-Panel in der Spalte). Ein Lauf
  // dorthin würde sonst still nichts anzeigen.
  brainstormRunActArchived(run) {
    if (!run || run.act_id == null) return false;
    const act = (this.acts || []).find(a => a.id === run.act_id);
    return !!(act && act.archiviert);
  },

  openBrainstormRunChecked(run) {
    if (!run || run.act_id == null) return;
    if (this.brainstormRunActArchived(run)) {
      this.errorMessage = window.__app.t('plot.brainstorm.actArchived');
      return;
    }
    // Das Panel sitzt in der Zelle — eingeklappt oder im anderen Reiter bliebe es unsichtbar.
    this.setPlotView('board');
    this._revealAct(run.act_id);
    this._revealThread(run.thread_id);
    this.openBrainstormRun(run);
  },

  // ── Tastatur in den teleportierten Menüs (role=menu) ─────────────────────
  _rememberMenuTrigger(ev) { this._menuTriggerEl = ev?.currentTarget || null; },

  plotMenuRestoreFocus() {
    const el = this._menuTriggerEl;
    this._menuTriggerEl = null;
    if (el && el.isConnected) el.focus();
  },

  _plotMenuItems(menu) {
    return [...(menu?.querySelectorAll('[role="menuitem"]:not([disabled])') || [])];
  },

  // Beim Öffnen den ersten Eintrag fokussieren. rAF: x-show hat das Menü im
  // selben Tick erst sichtbar geschaltet, ein unsichtbares Element nimmt keinen Fokus.
  plotMenuFocusFirst(menu) {
    requestAnimationFrame(() => { this._plotMenuItems(menu)[0]?.focus(); });
  },

  // Pfeiltasten/Home/End wandern durch die Einträge (WAI-ARIA Menu-Pattern).
  plotMenuKeydown(e, menu) {
    const items = this._plotMenuItems(menu);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === 'ArrowDown') next = items[(i + 1) % items.length];
    else if (e.key === 'ArrowUp') next = items[(i - 1 + items.length) % items.length];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    if (!next) return;
    e.preventDefault();
    next.focus();
  },
};
