// Alpine.data('bookOrganizerCard') — Sub-Komponente Buchorganizer.
//
// Reorder/Move (DnD via SortableJS, lazy), Create/Rename/Delete für Kapitel +
// Seiten + Undo/Redo (max 10 Aktionen). Keine KI, keine Job-Queue — direkter
// Storage-Zugriff via contentRepo (Domain-Repository, /content/*).
//
// Speicher-Strategie: nach jeder erfolgreichen Mutation patchen wir den
// Seitenbaum-Store IN-PLACE. Kein `loadPages()` (würde nav.pages + nav.tree
// reassignen → ganze App-UI re-rendert, sichtbarer Flicker). Seitenbaum liest
// dieselben Items, die wir mutieren, und re-rendert nur die betroffenen Stellen
// via Alpine-Deep-Reactivity.
//
// Re-Snapshot der Card-Visualisierung passiert über Events (`pages:loaded`,
// `page:removed`, `page:added`, `chapter:added`, `chapter:removed`,
// `tree:renamed` — siehe extraListeners unten, alle über `_requestRerender`)
// — nicht über einen $watch der Tree-Identität, sonst würden eigene
// Reassignments im Tree zur Selbst-Reentry führen.
//
// Methoden-Pool kommt aus ../book-organizer.js (Slices: dnd, persist, mirror,
// crud, history, view, view-menu, redaktion).

import { setupCardLifecycle } from './card-lifecycle.js';
import { loadSortable } from '../lazy-libs.js';
import { bookOrganizerMethods } from '../book-organizer.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { organizerViewState } from '../book-organizer/view-menu.js';
import { MAX_CHAPTER_DEPTH } from '../book-organizer/constants.js';
import { EVT } from '../events.js';
import { bindBoardHistoryKeys } from './board-history-keys.js';
import { boardHistoryState } from './board-history.js';
import { pickerPopoverState, pickerPopoverMethods } from '../picker-popover.js';

// Buch-skopierter State — SSoT fuer Initial-Wert, `book:changed` und
// `view:reset`. Factory (keine Konstante): Object.assign wuerde sonst dieselben
// Array-/Object-Referenzen ueber mehrere Resets hinweg teilen.
const freshState = () => ({
  workTree: [],      // [{ id, name, depth, parent_id, pages: [...], subchapters: [...] }]
  soloPages: [],     // [{ id, name, chapter_id: 0 }]
  chapterOpen: {},   // { [chapter_id]: bool } — per-Buch UI-Sicht
  organizerSearch: '',
  jumpToChapterId: '',
  activeRowCombo: null, // '<pageId>:<kind>' der gerade montierten Zeilen-Combobox
  // „In anderes Buch"-Picker (crud.js#openBookMove): Abschnitt + gewaehltes Zielbuch.
  bookMovePageId: null,
  bookMoveTarget: '',
  organizerStatus: '',
  organizerSaving: false,
  // Bearbeitungsstand (Slice book-organizer/redaktion.js). Die Stufen selbst
  // liegen in $store.badges.editStatus; `redaktionEnabled` wird true, sobald die
  // Kette des Buchs geladen ist — bis dahin rendert die Zeile keine Spalte.
  redaktionEnabled: false,
  redaktionSaving: {},   // { [page_id]: true } waehrend des PUT
  ...boardHistoryState(),
  _renamesInFlight: null, // Promise laufender Umbenennungen (crud.js#_trackRename)
  // Neuaufbau von aussen, vorgemerkt waehrend Zug/Speicherung (persist.js#_requestRerender).
  _rerenderPending: false,
  _redaktionPending: false,
  _memos: {},        // Cache für chapterLengthDist (siehe view.js#_memo)
});

export function registerBookOrganizerCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('bookOrganizerCard', () => ({
    ...freshState(),
    // Ansichts-Wahl: nicht buch-skopiert, darum ausserhalb von freshState.
    ...organizerViewState(),
    maxChapterDepth: MAX_CHAPTER_DEPTH, // Template-Guard fuer Sub-Kapitel-Button
    _sortables: [],
    // Laufende Speicherungen + Reset-Zaehler (persist.js#_beginSaving), ueberleben den Reset.
    _savesRunning: 0,
    _saveEpoch: 0,
    _lifecycle: null,
    _onHistoryKeydown: null,
    _cardEl: null,     // Karten-Wurzel fuer DOM-Abfragen (dnd.js#_cardRoot)
    _dragPressed: false, // Griff gedrueckt, Zug noch nicht begonnen (dnd.js#_initSortables)
    _dragActive: false, // SortableJS-Zug laeuft (dnd.js#_initSortables onStart/onEnd)
    ...pickerPopoverState(),
    ...actionMenuState(),

    init() {
      this._cardEl = this.$el;
      // Kein `resetState` im Lifecycle-Cfg (auch nicht als Factory, die der
      // Helper inzwischen unterstuetzt): beide Reset-Pfade sind hier
      // ueberschrieben, weil sie zusaetzlich Sortable destroyen muessen — ein
      // Override skippt `applyReset`, das Feld waere also toter Code. Wer die
      // Overrides je aufloest, gibt stattdessen `resetState: freshState` mit.
      this._lifecycle = setupCardLifecycle(this, {
        name: 'bookOrganizer',
        showFlag: 'showBookOrganizerCard',
        filterUsage: [{ scope: 'bookOrganizer', defaults: { organizerSearch: '', hideSummaries: false } }],
        onShow: async () => {
          await loadSortable();
          await this._rerender();
          // Parallel zum Render, nicht davor: die Seitenliste soll nicht auf
          // eine Metadaten-Abfrage warten, die sie auch nachtragen kann.
          this.loadRedaktion();
        },
        // book:changed feuert VOR loadPages — Sortable cleanen + State leeren,
        // der pages:loaded-Listener unten greift, sobald loadPages fertig ist.
        onBookChanged: (e, ctx) => {
          ctx.cancelBookMove();
          ctx._destroySortables();
          ctx._leaveSaving();
          Object.assign(ctx, freshState());
        },
        // Re-Klick auf offene Karte: lokaler Snapshot reicht — Drag/Rename/CRUD
        // mutieren nav.tree in-place, Server-Stand und Card-State sind in sync.
        // `loadPages` würde den Seitenbaum leeren + neu fetchen → Flicker.
        onCardRefresh: async (e, ctx) => {
          await ctx._rerender();
          ctx.loadRedaktion();
        },
        // Tab-Rueckkehr: der Wake-`loadPages` feuert `pages:loaded` (Listener
        // unten) — ein zweiter Neuaufbau hier waere doppelt.
        wake: 'skip',
        onViewReset: (e, ctx) => {
          ctx.cancelBookMove();
          ctx._destroySortables();
          ctx._leaveSaving();
          Object.assign(ctx, freshState());
        },
        extraListeners: [
          // Alle Fremd-Ereignisse gehen ueber `_requestRerender`: waehrend eines
          // Zugs oder einer eigenen Speicherung wird der Neuaufbau nur vorgemerkt
          // und danach nachgeholt (persist.js).
          { type: EVT.PAGES_LOADED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await loadSortable();
            // Buchwechsel bei offener Karte: `book:changed` hat den Slice-State
            // geleert, hier kommt der des neuen Buchs (samt Bearbeitungsstand).
            await this._requestRerender({ redaktion: true });
          } },
          // Seite ist aus dem Store verschwunden — durch ein Loeschen (Root:
          // `deletePageById`), einen Remote-Delete aus dem Collab-Feed oder einen
          // Move in ein anderes Buch. `_removePageFromTree` hat nav.tree/nav.pages,
          // Order-Maps und Diary-Cache schon nachgezogen (In-Place, kein Reload →
          // kein pages:loaded); hier fehlt nur noch der Workstate der Karte.
          { type: EVT.PAGE_REMOVED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await this._requestRerender();
          } },
          // Kapitel ausserhalb angelegt (Seitenbaum-Kontextmenü) — in-place in
          // nav.tree eingehängt, kein pages:loaded. Workstate nachziehen, damit
          // der nächste Order-PUT es mitschickt.
          { type: EVT.CHAPTER_ADDED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await this._requestRerender();
          } },
          // Abschnitt ausserhalb angelegt (Seitenbaum-Kontextmenü, erster Abschnitt
          // eines neuen Kapitels, Offline-Overlay) bzw. offline angelegter hat
          // seine echte ID — in-place eingehängt, kein pages:loaded. Ohne
          // Nachzug fehlte er im nächsten Order-PUT (Server: MISSING_PAGE).
          { type: EVT.PAGE_ADDED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await this._requestRerender();
          } },
          // Kapitel ausserhalb geloescht (Seitenbaum-Kontextmenue) — ebenso in-place
          // aus nav.tree genommen; der naechste Order-PUT darf es nicht mehr nennen.
          { type: EVT.CHAPTER_REMOVED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await this._requestRerender();
          } },
          // Umbenannt im Editor-Kopf oder Seitenbaum-Kontextmenü (in-place
          // gespiegelt, kein pages:loaded).
          { type: EVT.TREE_RENAMED, handler: async () => {
            if (!window.__app.showBookOrganizerCard) return;
            await this._requestRerender();
          } },
        ],
      });

      // Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z + Cmd/Ctrl+Y — Guards (Karte sichtbar,
      // kein Eingabefeld, kein offener Dialog) in board-history-keys.js.
      this._onHistoryKeydown = bindBoardHistoryKeys({
        isVisible: () => !!window.__app?.showBookOrganizerCard,
        onUndo: () => this.historyUndo(),
        onRedo: () => this.historyRedo(),
        signal: this._lifecycle.signal,
      });

      // Bei aktiver Suche bricht Reorder über gefiltertem DOM die Reihenfolge —
      // Sortable-Instances werden in dem Fall disabled, statt das Suchfeld
      // selbst zu sperren. Such-Toggle erzeugt/entfernt zusätzlich x-if-gated
      // Page-ULs im DOM → Sortable danach neu binden.
      this.$watch('organizerSearch', () => {
        this._reattachSortables();
      });

      // Waehrend einer Speicherung startet kein Zug (view.js#_refreshSortableDisabled).
      this.$watch('organizerSaving', () => this._refreshSortableDisabled());
    },

    destroy() {
      this.closeActionMenu();
      this._destroySortables();
      this._lifecycle?.destroy();
    },

    ...pickerPopoverMethods,
    ...actionMenuMethods,
    ...bookOrganizerMethods,
  }));
}
