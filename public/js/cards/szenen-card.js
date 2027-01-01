// Alpine.data('szenenCard') — Sub-Komponente der Szenen-Karte.
//
// Eigener State: Lade-Flag, Fehlerzeile, Ansicht (Liste/Grid).
// Geteilt:
//   - `szenen` (Alpine.store('catalog'))
//   - `szenenFilters`/`selectedSzeneId` (Alpine.store('catalogUi'))
// Root behält nur `loadSzenen` (von komplett-Job, Orte, Palette, Kapitel-Dashboard
// u.a. gerufen). Sortierung, Verteilungen und Filter-Optionen sind reine
// Funktionen in ../book/szenen-stats.js; hier werden sie nur an die
// Buchreihenfolge des Roots gebunden.
import { CARD_REQUEST } from './card-request.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { memoMethods } from './card-memo.js';
import { isSelectedBook } from './book-guard.js';
import {
  applySzenenFilters, sortSzenen, szenenGridRows, szenenNachKapitel, szenenNachSeite,
  szenenNachFigur, szenenWertungCounts, szenenKapitelOptionen, szenenSeitenOptionen,
  sortSchwaechste, buildKapitelLabels, wertungOf, SZENEN_VIEW_DEFAULTS,
} from '../book/szenen-stats.js';
import { numberedKapitelLabel } from '../chapter-filter.js';
import { isSearching, rankByQuery } from '../search-rank.js';
import { chapterRef, groupByChapter, ungrouped, groupByChapterItem } from '../chapter-groups.js';
import { lsGet, lsSet } from '../safe-storage.js';
import { fetchJson } from '../utils/net.js';
import { plotBacklinkMethods } from '../book/plot-backlinks.js';
import { listWindowState, listWindowMethods } from '../list-window.js';
import { entityMergePickerState, entityMergePickerResetState, entityMergePickerMethods } from '../book/entity-merge-picker.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { isRowBodyClick } from '../row-click.js';

// Plaketten je Reihe der Verteilung, bevor «Weitere anzeigen» den Rest bringt.
const VERTEILUNG_MAX = 24;

export function registerSzenenCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('szenenCard', () => ({
    szenenError: '',
    staleDeleting: false,
    viewMode: lsGet('szenen.viewMode') === 'grid' ? 'grid' : 'list', // 'list' | 'grid'
    // Lektorat-Block im Szenen-Detail: Klappzustand je Browser, Default zu.
    lektoratOpen: lsGet('szenen.lektoratOpen') === '1',
    _lifecycle: null,
    _memos: {},
    // Map Szenen-id → Beats, deren Verankerung diese Szene trifft (Detail „Im Plot“).
    plotBacklinks: {},
    // Liste rendert schrittweise (list-window.js), wie Orte und Ereignisse.
    ...listWindowState(),
    // «Zusammenführen mit …» (Menü, Zeilen-Knopf verwaister Szenen): geteilter Merge-Picker.
    ...entityMergePickerState(),
    // Aktionsmenü je Szenenzeile (action-menu.js); Ziel = figure_scenes.id.
    ...actionMenuState(),
    ...memoMethods,
    ...plotBacklinkMethods,
    ...listWindowMethods,
    ...entityMergePickerMethods,
    ...actionMenuMethods,

    // Szenen sind read-only: Titel-Knopf, Chevron und übriger Zeilenkörper klappen
    // auf/zu (DESIGN.md «Listen-Anriss»); der Zeilenkörper nur per Maus.
    szeneToggleOpen(s) {
      const ui = Alpine.store('catalogUi');
      ui.selectedSzeneId = ui.selectedSzeneId === s.id ? null : s.id;
    },
    szeneRowBodyClick(s, ev) {
      if (isRowBodyClick(ev)) this.szeneToggleOpen(s);
    },
    szeneOpenMenu(ev, s) {
      this.openActionMenu(ev, 'szene:' + s.id, s.id);
    },
    szeneMenuSzene() {
      return this._szenen.find(s => s.id === this.actionMenuTarget) || null;
    },

    get _filters() { return Alpine.store('catalogUi').szenenFilters; },
    get _szenen() { return Alpine.store('catalog').szenen; },

    // Buchposition einer Szene: Kapitel/Seite über die ID (gleichnamige Kapitel
    // bleiben getrennt), Name nur als Fallback für verwaiste Referenzen.
    _order() {
      const root = window.__app;
      return {
        chapterIdx: (s) => {
          const i = s.chapter_id != null ? root._chapterIdIdx(s.chapter_id) : 9999;
          return i !== 9999 ? i : root._chapterIdx(s.kapitel);
        },
        pageIdx: (s) => (s.page_id != null ? root._pageIdIdx(s.page_id) : root._pageIdx(s.seite)),
      };
    },
    // Memo-Deps: Szenen-Array + Sortier-Indexe des Baums (werden bei jedem
    // Baum-Umbau neu zugewiesen) + Kapitel-Labels.
    _baseDeps() {
      const root = window.__app;
      return [this._szenen, root._chapterIdOrderMap, root._chapterOrderMap,
        root._pageIdOrderMap, root._pageOrderMap, this._kapitelLabels()];
    },
    _filterDeps() {
      const f = this._filters;
      return [f.suche, f.wertung, f.figurId, f.kapitelId, f.seiteId, f.ortId];
    },

    _kapitelLabels() {
      const tree = Alpine.store('nav').tree;
      return this._memo('labels', [tree, window.__app?._treeRev], () => buildKapitelLabels(tree));
    },
    // Auswertungs-Label mit Kapitelnummer (app-ui.js#_kapitelLabel).
    kapitelLabel(chapterId, fallback) {
      if (chapterId == null) return fallback || '';
      const name = this._kapitelLabels().get(chapterId);
      if (!name) return fallback || '';
      return numberedKapitelLabel(window.__app?._kapitelNummer?.(chapterId), name);
    },
    _labelOf() { return (id, n) => this.kapitelLabel(id, n); },

    wertungOf,

    _ranked(list) { return rankByQuery(list, this._filters.suche, s => [[s.titel], [s.kommentar]]); },
    get szenenFiltered() {
      return this._memo('filtered', [...this._baseDeps(), ...this._filterDeps()],
        () => this._ranked(sortSzenen(applySzenenFilters(this._szenen, this._filters), this._order(), this._szenen)));
    },
    // Listenansicht: sortiert und nach Kapitel gruppiert (chapter-groups.js). Das Grid
    // sortiert selbst über seine Spaltenköpfe und liest darum `szenenFiltered`.
    get szenenGruppiert() { return Alpine.store('catalogUi').szenenView.groupByChapter; },
    get _szenenListe() {
      const list = this.szenenFiltered;
      const { sort } = this._filters;
      const grouped = this.szenenGruppiert;
      return this._memo('liste', [list, sort, grouped, this._kapitelLabels()], () => {
        const sorted = sort === 'schwach' ? this._ranked(sortSchwaechste(list)) : list;
        if (!grouped) return ungrouped(sorted);
        const { chapterIdx } = this._order();
        return groupByChapter(sorted, s => chapterRef([s.chapter_id], {
          labelOf: id => this.kapitelLabel(id, ''), idxOf: () => chapterIdx(s), name: s.kapitel || '', nameIdx: chapterIdx(s),
        }), undefined, { ranked: isSearching(this._filters.suche) });
      });
    },
    get szenenListe() { return this._szenenListe.list; },
    // Kapitelkopf über der ersten Szene jedes Kapitels, als Liste für das x-for (0 oder 1).
    kapitelKoepfeVor(id) {
      const kopf = this._szenenListe.heads.get(id);
      return kopf ? [kopf] : [];
    },
    // Ansichts-Menü der Filterleiste (view-menu.html); das Grid kennt keine Gruppen.
    viewMenuSpec() {
      const t = (k, p) => window.__app.t(k, p);
      const view = Alpine.store('catalogUi').szenenView;
      return { tip: t('chapterGroups.tip'), items: this.viewMode !== 'list' ? [] : [groupByChapterItem({
        base: SZENEN_VIEW_DEFAULTS.groupByChapter, on: view.groupByChapter,
        toggle: () => { view.groupByChapter = !view.groupByChapter; },
      }, t)] };
    },
    get gridRows() {
      const list = this.szenenFiltered;
      return this._memo('grid', [list], () => szenenGridRows(list, this._order()));
    },

    get nachKapitel() { return this._memo('nachKapitel', this._baseDeps(), () => szenenNachKapitel(this._szenen, this._order(), this._labelOf())); },
    get nachSeite() { return this._memo('nachSeite', this._baseDeps(), () => szenenNachSeite(this._szenen, this._order(), this._labelOf())); },
    get nachFigur() {
      const figuren = Alpine.store('catalog').figuren;
      return this._memo('nachFigur', [this._szenen, figuren], () => szenenNachFigur(this._szenen, figuren));
    },
    // Verteilung pro Abschnitt: unter einem Kapitelfilter nur dessen Abschnitte.
    get nachSeiteGezeigt() {
      const k = this._filters.kapitelId;
      return this._memo('seiteGezeigt', [this.nachSeite, k], () => (k ? this.nachSeite.filter(p => String(p.chapterId) === String(k)) : this.nachSeite));
    },
    // Lange Plaketten-Reihen starten gekürzt; der Rest kommt auf Knopfdruck.
    verteilungAlle: { figur: false, seite: false },
    verteilungKurz(list, art) { return this.verteilungAlle[art] ? list : list.slice(0, VERTEILUNG_MAX); },
    verteilungRest(list, art) { return this.verteilungAlle[art] ? 0 : Math.max(0, list.length - VERTEILUNG_MAX); },
    get wertungCounts() { return this._memo('wertung', [this._szenen], () => szenenWertungCounts(this._szenen)); },
    get activeCount() { return this._memo('active', [this._szenen], () => this._szenen.filter(s => !s.stale).length); },
    get staleCount() { return this._szenen.length - this.activeCount; },

    get kapitelOptionen() { return this._memo('kapOpt', this._baseDeps(), () => szenenKapitelOptionen(this._szenen, this._order(), this._labelOf())); },
    get seitenOptionen() {
      const kapitelId = this._filters.kapitelId;
      return this._memo('seiteOpt', [...this._baseDeps(), kapitelId], () => szenenSeitenOptionen(this._szenen, kapitelId, this._order()));
    },

    // Klicks in der Verteilung setzen den passenden Filter (erneuter Klick hebt ihn auf).
    isFigurFilter(id) { return this._filters.figurId === id; },
    toggleFigurFilter(id) { this._filters.figurId = this.isFigurFilter(id) ? '' : id; },
    isKapitelFilter(row) { return row.chapterId != null && String(this._filters.kapitelId) === String(row.chapterId) && !this._filters.seiteId; },
    toggleKapitelFilter(row) {
      if (row.chapterId == null) return;
      const on = this.isKapitelFilter(row);
      this._filters.kapitelId = on ? '' : row.chapterId;
      this._filters.seiteId = '';
    },
    isSeiteFilter(row) { return row.pageId != null && String(this._filters.seiteId) === String(row.pageId); },
    toggleSeiteFilter(row) {
      if (row.pageId == null || row.chapterId == null) return;
      if (this.isSeiteFilter(row)) { this._filters.seiteId = ''; return; }
      this._filters.kapitelId = row.chapterId;
      this._filters.seiteId = row.pageId;
    },

    // Einzelne Stale-Szene löschen. Nur für stale-Einträge (Server prüft ebenfalls).
    // CASCADE räumt scene_figures/scene_locations + research_item_links mit.
    async deleteStale(s) {
      if (!s?.stale) return;
      const app = window.__app;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!await app.appConfirm({
        message: app.t('szenen.confirmDeleteStale', { name: s.titel }),
        confirmLabel: app.t('common.delete'), danger: true,
      })) return;
      if (!isSelectedBook(bookId)) return;
      this.szenenError = '';
      try {
        await fetchJson(`/figures/scenes/${bookId}/${s.id}`, { method: 'DELETE' });
        if (!isSelectedBook(bookId)) return;
        Alpine.store('catalog').szenen = this._szenen.filter(x => x.id !== s.id);
      } catch (e) {
        console.error('[szenen.deleteStale]', e);
        if (isSelectedBook(bookId)) this.szenenError = app.t('szenen.deleteFailed');
      }
    },

    // Alle Stale-Szenen des Buchs auf einmal (gleicher Endpunkt wie die Danger-Zone).
    async deleteAllStale() {
      const n = this.staleCount;
      if (!n || this.staleDeleting) return;
      const app = window.__app;
      const bookId = Alpine.store('nav').selectedBookId;
      if (!await app.appConfirm({
        message: app.tn('szenen.confirmDeleteAllStale', n),
        confirmLabel: app.t('common.delete'), danger: true,
      })) return;
      if (!isSelectedBook(bookId)) return;
      this.staleDeleting = true;
      this.szenenError = '';
      try {
        await fetchJson(`/figures/scenes/${bookId}/stale`, { method: 'DELETE' });
        if (!isSelectedBook(bookId)) return;
        Alpine.store('catalog').szenen = this._szenen.filter(x => !x.stale);
      } catch (e) {
        console.error('[szenen.deleteAllStale]', e);
        if (isSelectedBook(bookId)) this.szenenError = app.t('szenen.deleteFailed');
      } finally {
        if (isSelectedBook(bookId)) this.staleDeleting = false;
      }
    },

    // Sprung in den Abschnitt der Szene mit genau dem Lektorat-Eintrag geöffnet,
    // aus dem die Wertung stammt (Muster fehler-heatmap.js#fehlerHeatmapJumpToPage).
    // Fehlt der Eintrag im Verlauf (inzwischen gelöscht), bleibt es beim Abschnitt.
    async openLektoratEntry(s) {
      const root = window.__app;
      const page = (Alpine.store('nav').pages || []).find(p => String(p.id) === String(s.page_id));
      if (!page) return;
      await root.selectPage(page);
      if (String(root.currentPage?.id) !== String(page.id)) return;
      const entry = (root.pageHistory || []).find(e => String(e.id) === String(s.lektorat?.check_id));
      if (entry && root.activeHistoryEntryId !== entry.id) await root.loadHistoryEntry(entry);
    },

    init() {
      this.$watch('viewMode', (v) => lsSet('szenen.viewMode', v));
      this.$watch('lektoratOpen', (v) => lsSet('szenen.lektoratOpen', v ? '1' : '0'));
      // Ausgewählte Szene muss im gerenderten Fenster stehen (Deep-Link, Palette);
      // beobachtet wird der Index, weil die Auswahl oft vor der Liste steht.
      this.$watch(() => {
        const id = Alpine.store('catalogUi').selectedSzeneId;
        return id == null ? -1 : this.szenenListe.findIndex(s => s.id === id);
      }, (idx) => this.listWindowReveal(idx));
      this._lifecycle = setupCardLifecycle(this, {
        name: 'szenen',
        showFlag: 'showSzenenCard',
        tabRequest: { key: CARD_REQUEST.SZENEN_TAB, apply: (tab) => { this.viewMode = tab; }, current: () => this.viewMode },
        resetState: () => ({ plotBacklinks: {}, szenenError: '', staleDeleting: false, verteilungAlle: { figur: false, seite: false }, _memos: {}, ...entityMergePickerResetState(), ...listWindowState() }),
        load: (root) => {
          this.loadPlotBacklinks('scene');
          return root.loadSzenen(Alpine.store('nav').selectedBookId);
        },
      });
    },

    destroy() {
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },
  }));
}
