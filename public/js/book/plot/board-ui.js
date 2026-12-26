// Plot-Werkstatt: Ansichts-Werkzeuge des Boards — Dichte-Modus, einklappbare
// Akte, Leer-Zustand-Einstieg, Tastatur-Bedienung der beiden teleportierten
// Menüs (Strang-Aktionen, Fundstellen) und der Archiv-Hinweis beim Öffnen eines
// Brainstorm-Laufs. Reine Anzeige-Achsen: nichts hier schreibt auf den Server.

import { lsGetJSON, lsSetJSON } from '../../safe-storage.js';
import { getUserPref, setUserPref } from '../../local-prefs.js';

// Dichte: 'normal' (Beschreibung auf drei Zeilen gekappt) | 'compact' (nur die
// Kopfzeile der Beat-Karte). Per User persistiert wie plotHideImBuch — eine
// Arbeitsgewohnheit über alle Bücher, kein buch-skopierter Filter.
const DENSITY_PREF_KEY = 'plotDensity';
const DENSITIES = ['normal', 'compact'];

// Eingeklappte Akte: pro Buch + User, Schlüssel nach dem Muster der übrigen
// Buch-Prefs (`sw:<bereich>:<email>:<bookId>`), damit storage-sweep.js sie mit
// dem Buch abräumt.
const COLLAPSED_AREA = 'plotActsCollapsed';

export function plotBoardUiState() {
  return {
    plotDensity: 'normal',
    // { [actId]: true } — eingeklappte Akt-Spalten des aktuellen Buchs.
    collapsedActs: {},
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
    this._loadCollapsedActs();
    this.$watch(() => Alpine.store('nav').selectedBookId, () => this._loadCollapsedActs());
    // Ein anderer Prüflauf bringt andere Befund-Typen mit — der Typ-Filter des
    // alten Laufs liesse die Liste sonst womöglich leer erscheinen.
    this.$watch('consistencyResult', () => { this.konfliktTypFilter = ''; });
  },

  // ── Dichte ───────────────────────────────────────────────────────────────
  setPlotDensity(compact) {
    this.plotDensity = compact ? 'compact' : 'normal';
    setUserPref(Alpine.store('session').currentUser?.email, DENSITY_PREF_KEY, this.plotDensity);
  },

  // Ansichts-Menü der Filterleiste (view-menu.html, Vertrag in view-menu.js):
  // Archiv nur, solange es archivierte Akte gibt — sonst wirkt der Haken nicht;
  // die Beat-Schalter nur, solange es Beats gibt.
  viewMenuSpec() {
    const t = (k, p) => window.__app.t(k, p);
    const items = [];
    if (this.archivedActCount() > 0) {
      items.push({ kind: 'toggle', key: 'archived', on: this.plotShowArchived,
        label: t('plot.archive.show', { n: this.archivedActCount() }),
        toggle: () => { this.plotShowArchived = !this.plotShowArchived; } });
    }
    if (this.beats.length > 0) {
      items.push({ kind: 'toggle', key: 'hideImBuch', on: this.plotHideImBuch,
        label: t('plot.filter.hideImBuch'),
        toggle: () => { this.plotHideImBuch = !this.plotHideImBuch; } });
      items.push({ kind: 'toggle', key: 'density', on: this.plotDensity === 'compact',
        label: t('plot.density.compact'),
        toggle: () => this.setPlotDensity(this.plotDensity !== 'compact') });
    }
    return { tip: t('plot.view.tip'), items };
  },

  // ── Akte einklappen ──────────────────────────────────────────────────────
  _collapsedKey() {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) return null;
    return `sw:${COLLAPSED_AREA}:${Alpine.store('session').currentUser?.email || ''}:${bookId}`;
  },

  _loadCollapsedActs() {
    const key = this._collapsedKey();
    const ids = key ? lsGetJSON(key, []) : [];
    const map = {};
    for (const id of Array.isArray(ids) ? ids : []) map[id] = true;
    this.collapsedActs = map;
  },

  isActCollapsed(actId) { return !!this.collapsedActs[actId]; },

  // Akt-Spalte sichtbar machen: aufklappen, ein archivierter Akt holt das Archiv
  // ein. Mit `scroll` danach in den Blick (Plot-Chat: neuer/geänderter Akt).
  _revealAct(actId, { scroll = false } = {}) {
    const act = this.acts.find(a => a.id === actId);
    if (act?.archiviert && !this.plotShowArchived) this.plotShowArchived = true;
    if (this.isActCollapsed(actId)) this.toggleActCollapsed(actId);
    if (scroll) {
      this.$nextTick(() => this.$root?.querySelector(`[data-act-id="${actId}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' }));
    }
  },

  // ── Beat von aussen ansteuern ────────────────────────────────────────────
  // Einziger Weg, einen Beat aus einer Stelle ausserhalb seiner Karte zu öffnen
  // (Spannungsbogen-Punkt, Deep-Link #book/X/plot/<beatId>, Beziehungs-Chip):
  // erst sichtbar machen (_revealBeat: Filter ab, Akt auf, Archiv/Verworfene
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
    const key = this._collapsedKey();
    if (key) lsSetJSON(key, Object.keys(next).map(Number));
  },

  // ── Leer-Zustand: ersten Akt anlegen ─────────────────────────────────────
  // Ohne Strang lebt das Eingabefeld im flachen Board (addingAct); gibt es schon
  // Stränge (alle Akte gelöscht), rendert das Grid — dort heisst der Weg
  // „geteilten Akt anlegen" (addingActScope = null). Ein addingAct = true allein
  // bliebe dann unsichtbar, der Knopf wäre tot.
  startFirstAct() {
    if ((this.threads || []).length) { this.startAddAct(null); return; }
    this.addingAct = true;
    this.$nextTick(() => this.$root?.querySelector('#partial-plot-board-flat .plot-new-act-input')?.focus());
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
