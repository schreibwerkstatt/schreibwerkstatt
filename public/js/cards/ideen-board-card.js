// Alpine.data('ideenBoardCard') — Ideen-Board: alle Notizen und Pendenzen eines
// Buches auf einem Brett.
//
// Verhaeltnis zur Ideen-Karte (`ideenCard`): dieselben Zeilen, zwei Fragen. Die
// Ideen-Karte steht neben dem Editor und beantwortet „was ist an DIESER Stelle
// offen"; das Board steht fuer sich und beantwortet „was ist im ganzen Buch
// offen und wie weit ist es". Darum ist es eine eigene Hauptkarte (exklusiv,
// Buch-skopiert) und nicht ein zweiter Modus der Ideen-Karte, die parallel zum
// Editor lebt.
//
// User-privat wie die Ideen selbst: `ideen.user_email` ist Sichtbarkeits-Scope,
// nicht Attribution — auf einem geteilten Buch sieht jeder sein eigenes Brett.

import { changeAsides } from '../app/aside-change.js';
import { CARD_REQUEST } from './card-request.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { EVT } from '../events.js';
import { attachFullscreenSync, toggleWrapFullscreen } from '../fullscreen.js';
import { dragIdle } from '../sortable-dnd.js';
import { ideenCheckState } from '../book/ideen-check.js';
import { ideenBoardMethods } from '../book/ideen-board.js';
import { pickerPopoverState } from '../picker-popover.js';
import { selectionState } from '../selection-bar.js';
import { actionMenuState } from '../action-menu.js';
import { boardHistoryState } from './board-history.js';
import { bindBoardHistoryKeys } from './board-history-keys.js';
import { buildLaneOrder, laneKeySet } from '../book/ideen-board/model.js';
import { LANE_BOOK, IDEE_STATUSES, ideeLaneKey } from '../book/ideen-shared.js';
import { ideenChatMethods, ideenChatState } from '../chat/ideen-chat.js';

// Filterleiste pro Buch im localStorage. `showVerworfen` steht bewusst per
// Default auf false: das Board ist eine Pendenzenliste, und was man verworfen
// hat, soll beim Oeffnen nicht mitarbeiten. Die Spalte bleibt sichtbar (mit
// ihrem Zaehler), nur ihre Karten sind eingeklappt — verworfen ist eine Stufe,
// kein Loeschen.
//
// Im selben Scope liegt die KLAPPUNG (`collapsedLanes`, `collapsedChapters` —
// je eine Liste von Bahn-Keys): sie ist wie der Filter eine Sicht auf dasselbe
// Buch und soll den Kartenwechsel ueberleben — wer ein Buch mit dreissig
// Kapiteln einmal zusammengeklappt hat, will das nicht bei jedem Oeffnen
// wiederholen. Ein eigener Scope waere ein zweiter Schluessel fuer dieselbe
// Frage „wie sieht dieses Board fuer mich aus".
const IDEEN_BOARD_FILTER_SCOPES = [
  {
    scope: 'ideenBoard',
    defaults: { filterChapterId: '', showErledigt: false, showVerworfen: false, query: '', collapsedLanes: [], collapsedChapters: [], columnSort: {}, view: 'board' },
    usageSkip: ['collapsedLanes', 'collapsedChapters'],
  },
];

export function registerIdeenBoardCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('ideenBoardCard', () => ({
    ideen: [],
    laneOrder: [],
    // Aktive Stufen des Buches (book_settings.ideen_stages, kommt mit
    // /ideen/board). Default alle — so sieht ein Buch ohne Einstellung aus.
    stages: [...IDEE_STATUSES],
    // Native-Fullscreen-Status (gespiegelt vom fullscreenchange-Listener) —
    // mehr Platz fuers Raster; die Spalten wachsen ueber den Container mit.
    ideenBoardFullscreen: false,

    // Filterleiste + Klappung (Besitz: IDEEN_BOARD_FILTER_SCOPES).
    filterChapterId: '',
    showErledigt: false,
    showVerworfen: false,
    query: '',
    // Nur Ideen mit Hinweis des Auto-Erledigt-Checks zeigen (Filter-Chip
    // «Scheint eingelöst»). Bewusst NICHT im Filter-Scope: der Vorrat leert sich
    // durchs Abhaken, ein gespeicherter Haken zeigte beim nächsten Öffnen ein
    // leeres Board.
    onlyHints: false,
    // Filter-Chip «Potenziell veraltet»: liegengeblieben oder Abschnitt seither
    // stark umgeschrieben (isOutdatedIdee in ideen-board/list.js). Aus demselben
    // Grund wie `onlyHints` nicht im Filter-Scope.
    onlyStale: false,
    // Filter-Chip «Überfällig»: offen, Fälligkeit vor heute (ideenBoardActions
    // .overdueCount). Wie `onlyHints` nicht im Filter-Scope — der Vorrat leert sich.
    onlyOverdue: false,
    // IDs offener Abschnitts-Ideen, deren Abschnitt seit ihrer Anlage stark
    // umgeschrieben wurde (GET /ideen/board → rewritten_ids). Neue Liste je Laden.
    rewrittenIds: [],
    // Reihenfolge der Karten pro Spalte: Map Stufe → { by, dir }
    // (cards/board-column-sort.js). Ohne Eintrag die
    // urspruengliche, per Drag gespeicherte Position (ideen.sort_order). Immer
    // als NEUES Objekt schreiben — der Default oben ist geteilt.
    columnSort: {},
    // Bahn-Keys. Immer als NEUE Liste schreiben (toggleLaneFold/toggleChapterFold
    // in ideen-board/actions.js) — die Defaults oben sind ein geteiltes Objekt,
    // und der Board-Memo vergleicht seine Deps per Identitaet.
    collapsedLanes: [],
    collapsedChapters: [],
    // Ansicht: 'board' (Raster Bahn × Stufe) oder 'list' (flache Tabelle mit
    // Ort, Alter, Mehrfachauswahl — ideen-board/list.js). Im Filter-Scope, weil
    // sie wie der Filter zur Frage „wie sieht dieses Board fuer mich aus" gehoert.
    view: 'board',

    newContent: '',
    newLaneKey: LANE_BOOK,
    // Im Board angelegte Kapitel: ihre Bahn steht auch leer im Raster
    // (model.js#buildBoard `pinnedLanes`), bis die Karte zuruecksetzt.
    pinnedLaneKeys: [],
    // Zuordnen einer Buch-Idee (ohne Anker) zu Kapitel/Seite.
    assigningId: null,
    // Fälligkeits-Picker (ideen-board/due.js): offene Idee + Entwurf des Datumsfelds.
    dueId: null,
    dueDraft: '',
    assignLaneKey: '',
    editingId: null,
    editingDraft: '',

    // Verknuepfungs-Picker (ideen-links.js).
    linkTargets: {},
    _linkTargetsBookId: null,
    linkPickerIdeeId: null,
    linkPickerKind: 'research',
    linkPickerTargetId: '',
    // Geometrie der Ideen-Popover (Verknuepfen, Verschieben/Zuordnen —
    // picker-popover.js).
    ...pickerPopoverState(),
    // Mehrfachauswahl der Liste (Idee-IDs); nicht persistiert.
    ...selectionState(),
    // Aktionsmenü einer Idee in Raster UND Liste (action-menu.js), Ziel = { ctx, id }.
    ...actionMenuState(),
    // Undo/Redo (Kern board-history.js, Records ideen-board/history.js).
    ...boardHistoryState(),
    // Sammelt die Einzelschritte eines Drops/einer Sammelaktion zu EINEM Record
    // (null = keine Gruppe offen).
    _historyGroup: null,

    loading: false,
    busy: false,
    // Zaehler fuer `_holdBusy` (ideen-board/actions.js): solange > 0, geben
    // Einzelschritte `busy` nicht frei.
    _busyHold: 0,
    errorMessage: '',

    // SortableJS-Instanzen der Status-Zellen (eine je Bahn × Spalte).
    _boardSortables: [],
    // Speicher des EINEN Memo-Helfers der Karte (_memo in ideen-board/actions.js).
    _memos: {},
    _boardLoadSeq: 0,  // Lade-Token (book-guard.js#loadToken)
    _boardBookId: null, // Buch, dessen vollständiger Bestand in `ideen` steht (_publishCounts)
    // «Aus Chats»: vorgeschlagene, nicht festgehaltene Ideen (ideen-board/chat-proposals.js).
    chatProposals: [],
    chatProposalDays: 30,
    chatProposalsOlder: false,
    _chatProposalSeq: 0,
    _lifecycle: null,
    _treeDropEl: null, _treeDropLane: '', _treeDropOff: null, _treeDropSpring: null, _boardDrops: null,
    ...ideenCheckState(),

    // Ideen-Chat: eigene Karte neben dem Board, Scope-Wurzel = Split (chat/ideen-chat.js). Vorschläge des Chats
    // laufen beim Übernehmen über dieselben /ideen-Routen wie die Board-Bearbeitung.
    ...ideenChatState(),

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        name: 'ideenBoard',
        showFlag: 'showIdeenBoardCard',
        tabRequest: { key: CARD_REQUEST.IDEEN_BOARD_TAB, apply: (tab) => this.setView(tab), current: () => this.view },
        filterScopes: IDEEN_BOARD_FILTER_SCOPES,
        filterUsage: [{ scope: 'ideenBoard', defaults: { onlyHints: false, onlyStale: false, onlyOverdue: false } }],
        resetState: { editingId: null, linkPickerIdeeId: null, assigningId: null, dueId: null, busy: false, selectedIds: [] },
        load: async () => { this.loadChatProposals(); return this.loadBoard(); },
        wake: () => { this.loadChatProposals(); return this.loadBoard({ silent: true }); },
        // Reset + bei offener Karte gleich das neue Buch laden — sonst bliebe
        // das Board leer stehen, bis jemand es neu öffnet.
        onBookChanged: () => {
          this.resetBoard(); this.resetIdeenChat(); changeAsides(window.__app, { type: 'chat', board: 'ideen', open: false });
          if (window.__app?.showIdeenBoardCard && Alpine.store('nav').selectedBookId) { this.loadChatProposals(); return this.loadBoard(); }
        },
        onViewReset: () => { this.resetBoard(); this.resetIdeenChat(); changeAsides(window.__app, { type: 'chat', board: 'ideen', open: false }); },
        // Offline vorgemerkte Ideen sind auf dem Server: neu laden, damit die
        // temporären IDs den echten weichen (repo/ideen-queue.js).
        extraListeners: [
          // Antwort eines Chats ist da: vielleicht mit neuen Vorschlägen.
          { type: EVT.JOB_FINISHED, handler: (e) => { if (/chat$/.test(e.detail?.type || '') && window.__app?.showIdeenBoardCard) this.loadChatProposals(); } },
          // Still: das Board bleibt stehen, nur die geänderten Zeilen kommen neu.
          { type: EVT.IDEEN_QUEUE_CHANGED, handler: (e) => { if (e.detail?.flushed && window.__app?.showIdeenBoardCard) this.loadBoard({ silent: true }); } },
        ],
      });
      this._bindIdeenChatLive(this._lifecycle.signal);

      // Cmd/Ctrl+Z · Cmd/Ctrl+Shift+Z · Ctrl+Y (Guards in board-history-keys.js);
      // gesperrt, solange der Fokus im offenen Inline-Edit steht.
      bindBoardHistoryKeys({
        isVisible: () => !!window.__app?.showIdeenBoardCard,
        isBlocked: (e) => this.editingId != null && !!e.target?.closest?.('.idee-board-edit'),
        onUndo: () => this.historyUndo(),
        onRedo: () => this.historyRedo(),
        signal: this._lifecycle.signal,
      });

      // Native Fullscreen-API: Status spiegeln (Toggle-Button + Esc-Exit).
      attachFullscreenSync({
        resolveWrap: () => this.$root,
        signal: this._lifecycle.signal,
        onChange: (active) => { this.ideenBoardFullscreen = active; },
      });

      // Der Baum traegt die Bahnen-REIHENFOLGE (SSoT book_order). Er wird
      // asynchron geladen und kann sich unter dem offenen Board aendern (neue
      // Seite, Umsortieren, Collab-Nachzug) — ohne diesen Watcher stuenden die
      // betroffenen Ideen in der Sammelbahn, bis jemand die Karte neu oeffnet.
      //
      // Verschwindet dabei der Anker einer Idee (Abschnitt/Kapitel geloescht),
      // hat der Server sie zur Buch-Idee gemacht (Content-Store deletePage/
      // deleteChapter) — die geladene Zeile zeigte noch den alten Anker, und
      // jede Bearbeitung in der Sammelbahn liefe gegen einen veralteten Stand.
      // Dann wird neu geladen statt nur umgeordnet.
      const syncLanes = () => {
        if (!window.__app?.showIdeenBoardCard) return;
        // Neue Bahnen binden die Sortables neu — nicht unter einer gegriffenen Karte.
        const idle = dragIdle();
        if (idle) { idle.then(syncLanes); return; }
        // Mit Aliassen: ein Kapitel-Anker in der Bahn eines Einabschnitts-Kapitels
        // geht ebenso verloren, wenn das Kapitel geloescht wird.
        const before = laneKeySet(this.laneOrder);
        this.laneOrder = buildLaneOrder(this.$store.nav.tree);
        this._memos = {};
        const after = laneKeySet(this.laneOrder);
        const lost = (this.ideen || []).some(i => {
          const k = ideeLaneKey(i);
          return k !== LANE_BOOK && before.has(k) && !after.has(k);
        });
        if (lost) this.loadBoard();
      };
      this.$watch(() => this.$store.nav.tree, syncLanes);

      // Die Auswahl der Liste folgt dem Filter: eine Sammelaktion trifft nur,
      // was gerade zu sehen ist.
      this.$watch(
        () => [this.filterChapterId, this.showErledigt, this.showVerworfen, this.query, this.onlyHints, this.onlyStale, this.onlyOverdue].join('|'),
        () => this._pruneSelection(),
      );

      // Bahnen kommen und gehen mit dem Filter; die Drop-Zonen haengen an den
      // gerenderten Zellen und muessen darum neu angebunden werden, sobald eine
      // Bahn dazukommt oder verschwindet (anders als im Recherche-Board mit
      // seinen vier festen Spalten).
      //
      // Beobachtet wird die BAHNEN-SIGNATUR, nicht die Filterfelder: `x-for` mit
      // `:key` behaelt die Zellen einer bleibenden Bahn als dieselben DOM-Knoten,
      // ihre Sortable-Instanzen sind also weiter gueltig. An `query` gehaengt
      // wuerde dagegen jeder Tastendruck alle Instanzen wegwerfen und neu bauen.
      this.$watch(
        () => this.lanes().map(l => l.lane.key).join('|'),
        () => this._ensureBoardSortables(),
      );

      // Ziehen INNERHALB einer Spalte gibt es nur, solange sie in ihrer
      // urspruenglichen Position steht; die Option wird an den bestehenden
      // Instanzen umgeschaltet.
      this.$watch(() => this.columnSort, () => this._applyManualSortOption());
    },

    destroy() {
      this.resetIdeenChat();
      this._lifecycle?.destroy();
      this._destroyBoardSortables();
      this._releasePickerPopover();
      this.closeActionMenu();
    },

    // Ganze Karte ins Native-Vollbild. Was sonst nach <body> haengt (Drag-
    // Ghost, Verknuepfungs-Picker), wird zur Anzeigezeit ins Vollbild-Element
    // umgehaengt — siehe actions.js#_initBoardSortables, ideen-links.js.
    async toggleIdeenBoardFullscreen() {
      try {
        await toggleWrapFullscreen(this.$root);
      } catch {
        this.errorMessage = window.__app.t('ideenBoard.error.fullscreen');
      }
    },

    ...ideenBoardMethods,
    ...ideenChatMethods,
  }));
}
