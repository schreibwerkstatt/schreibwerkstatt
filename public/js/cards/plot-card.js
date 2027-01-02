// Alpine.data('plotCard') — Sub-Komponente für die Plot-Werkstatt (Beat-Board).
// Buchebenen-Karte (exklusiv): Akte (Spalten) + Beats (Karten) + zwei KI-Jobs
// (Brainstorm, Consistency) + Plot-Chat-Panel (Vorschläge ans Board). Fachdaten leben lokal in der Karte (nicht im
// catalog-store), weil sie rein planend und nicht mit Figuren/Orten geteilt sind.

import { changeAsides } from '../app/aside-change.js';
import { plotMethods } from '../book/plot.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { attachFullscreenSync } from '../fullscreen.js';
import { loadSortable } from '../lazy-libs.js';
import { EVT } from '../events.js';
import { bindBoardHistoryKeys } from './board-history-keys.js';
import { boardHistoryState } from './board-history.js';
import { getUserPref, setUserPref } from '../local-prefs.js';
import { ideenBacklinkMethods } from '../book/ideen-backlinks.js';
import { plotChatMethods, plotChatState } from '../chat/plot-chat.js';
import { plotBoardUiState } from '../book/plot/board-ui.js';
import { konfliktActionState } from '../book/plot/konflikt-actions.js';
import { abgleichState } from '../book/plot/abgleich.js';
import { checksState } from '../book/plot/checks.js';
import { candidatesState } from '../book/plot/candidates.js';
import { plotLinksState } from '../book/plot/links.js';
import { CARD_REQUEST } from './card-request.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';

const HIDE_IM_BUCH_PREF_KEY = 'plotHideImBuch';
const HIDE_VERWORFEN_PREF_KEY = 'plotHideVerworfen';
const SHOW_ARCHIVED_PREF_KEY = 'plotShowArchived';

// Filterleiste pro Buch im localStorage (siehe public/js/filter-persist.js).
// `resetPlot` (book/plot/lifecycle.js) fasst `plotFilters` deshalb nicht an.
const PLOT_FILTER_SCOPES = [
  { scope: 'plotFilters', key: 'plotFilters', defaults: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' } },
];

export function registerPlotCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('plotCard', () => ({
    acts: [],

    // Ideen-Plaketten (Gegenrichtung der Ideen-Verknuepfung, read-only).
    // Map Ziel-ID → Ideen-Anrisse; geladen in loadIdeaBacklinks (non-fatal).
    ideaBacklinks: {},
    // Dasselbe für Stränge (Ideen mit target_kind 'thread') — zweite Map, s. ideen-backlinks.js.
    threadIdeaBacklinks: {},
    _ideaBacklinkBookId: null,
    // Handlungsstränge (Swimlanes): optionale zweite Ordnungsachse. Leeres Array
    // = flaches Board (heutiges Verhalten). Pro Buch + User, lokal in der Karte.
    threads: [],
    beats: [],
    // Gerichtete Beat-zu-Beat-Beziehungen (Kausalität + Setup/Payoff). Flache Liste
    // aus dem /plot-Payload ({ id, from_beat_id, to_beat_id, typ, from_titel,
    // to_titel }); die Beat-Karte gruppiert sie pro Beat (ausgehende Kanten).
    relations: [],
    // Temp-State fürs Anlegen einer Beziehung im Beat-Edit (Typ + Ziel-Beat).
    relDraftTyp: '',
    relDraftTarget: '',
    // Werkstatt-Figuren (draft_figures) des Buchs, fürs Beat-Picker + Badges.
    // Lokal in der Karte geladen (nicht im catalog-store — wie die Plot-Daten).
    draftFiguren: [],
    // Motiv-Katalog (Motiv-Werkstatt) fürs Beat-Motiv-Picker: id + name + theme_id
    // (für Gruppierung nach Thema). Die Badge-Farbe liefert der Server pro Beat
    // (beat.motifs[].farbe). Best-effort in loadBoard geladen — Board bleibt
    // Primärdaten, Motive nur Beilage. themesCatalog (id + name, Position-Reihenfolge)
    // liefert die Gruppen-Header + -Ordnung fürs Picker.
    motifsCatalog: [],
    themesCatalog: [],
    loading: false,
    busy: false,
    errorMessage: '',
    _memos: {},

    // O(1)-Lookup-Map id→Draft (gleiches Muster wie $app.figurenById): Getter
    // baut nur bei Referenz-Wechsel neu (loadBoard reassignt draftFiguren).
    get draftFigurenById() {
      if (this._draftFigMapRef !== this.draftFiguren) {
        this._draftFigMapRef = this.draftFiguren;
        this._draftFigMap = new Map((this.draftFiguren || []).map(d => [d.id, d]));
      }
      return this._draftFigMap;
    },

    // Strang-Lookup läuft über die Methode _threadById (board.js, SSoT) — kein
    // Card-Getter, weil ihn nur die reinen Methods-Module konsumieren.

    // Filter (Kapitel / Figur / Werkstatt-Figur) — wie szenen/ereignisse; filtert
    // die Beats pro Akt-Spalte rein fürs Rendering (beatsForAct bleibt ungefiltert
    // für Drag&Drop + Order-Persistenz).
    plotFilters: { kapitelId: '', figurId: '', draftFigurId: '', status: '', text: '' },

    // Umgesetzte Beats („im Buch") ausblenden — Arbeitsmodus „zeig mir nur, was
    // noch offen ist". Bewusst NEBEN plotFilters und NICHT in PLOT_FILTER_SCOPES:
    // das ist eine per User persistierte Gewohnheit, keine buch-skopierte
    // Filterauswahl. Im Scope läge sie pro Buch und `view:reset` würde sie über
    // `resetFilterScopes` abräumen; ebenso weist die Cross-Feature-Landung
    // applyDraftFigureFilter plotFilters komplett neu zu.
    plotHideImBuch: false,

    // Verworfene Beats ganz ausblenden (im flachen Board samt «N verworfen»-Zeile,
    // im Grid die durchgestrichenen Karten). Gewohnheit pro User wie plotHideImBuch.
    plotHideVerworfen: false,

    // Archivierte Akte einblenden. Ein archivierter Akt ist abgeschlossen (Beats
    // eingearbeitet) und verlässt die Board-Spalten — dieser Schalter holt ihn
    // zurück ins Bild (zum Nachlesen oder Wiederaufnehmen). Wie plotHideImBuch
    // eine per User persistierte Arbeitsgewohnheit, kein buch-skopierter Filter,
    // darum NEBEN plotFilters und nicht in PLOT_FILTER_SCOPES.
    plotShowArchived: false,

    // Beat-Edit / -Add
    editingBeatId: null,
    _beatDraftBase: null,   // Stand des Beats beim Öffnen des Bearbeitens
    beatDraft: { titel: '', beschreibung: '', status: 'geplant', chapter_id: '', intensitaet: null, zeit: '', figure_ids: [], draft_figure_ids: [], motif_ids: [], location_ids: [] },
    // Klapp-Zustand der Beat-Edit-Sektionen; bleibt beim Beat-Wechsel stehen.
    beatEditDetailsOpen: false,
    beatEditRelOpen: false,
    // Offenes «Beat hinzufügen»: Zell-Schlüssel `${actId}:${threadId|null}`.
    addingCell: null,
    newBeatTitel: '',
    lastNewBeatId: null, // für den Hinweis «durch den Filter ausgeblendet» (hiddenNewBeat)

    // Akt-Edit / -Add (Farbe: colorPicker-Instanz je Akt-Kopf)
    editingActId: null,
    actDraft: '',
    newActName: '',
    // Offenes «Akt hinzufügen»: false = aus, null = geteilter Akt (flaches Board
    // immer), <threadId> = strang-eigener Akt (Hybrid).
    addingActScope: false,

    // Strang-Edit / -Add / -Farbe (Swimlanes)
    editingThreadId: null,
    threadDraft: { name: '', farbe: null, figure_id: '', draft_figure_id: '', chapter_id: '' },
    addingThread: false,
    newThreadName: '',
    // Aktionsmenü (action-menu.js) für Beat, Akt und Strang; Schlüssel
    // `beat:<id>`, `act:<id>`, `thread:<laneId>` (book/plot/menu.js).
    ...actionMenuState(),

    // ID des Beats, dessen Anchor-Fundstellen-Popover offen ist (Single-Select).
    // Das Popover ist ein einzelnes, nach .card--plot teleportiertes .context-menu
    // (JS-positioniert) — die Beat-Karte lebt in einem overflow/transform-
    // Scrollcontainer, in dem ein verankertes Popover geclippt würde.
    beatOccPopoverBeatId: null,
    beatOccPopoverPos: { top: 0, left: 0 },
    // Dismiss-Controller (cards/dismiss.js) des offenen Fundstellen-Popovers.
    _occPopoverCloseHandler: null,

    // Eingeklappte „verworfen"-Beats pro Akt ({ [actId]: true }).
    verworfenOpen: {},

    // Native-Fullscreen-Status (gespiegelt vom fullscreenchange-Listener) — mehr
    // horizontaler Platz fürs Akt-Board. Toggle in plotMethods.togglePlotFullscreen.
    plotFullscreen: false,

    // Drag & Drop (SortableJS, eine Instanz pro Beat-Zelle — siehe book/plot/dnd.js).
    _sortables: [],
    _reattachQueued: false,
    // ID des gerade gezogenen Beats (von dnd.js#onBeatSortEnd gesetzt, von
    // beats.js#_dropBeat gelesen).
    _dragBeatId: null,

    // Undo/Redo (Kern cards/board-history.js, Records book/plot/history.js).
    // Gefüllt von den Mutations-Methoden, geleert von resetPlot/loadBoard und
    // vom Löschen eines Akts/Strangs.
    ...boardHistoryState(),

    // KI: Brainstorm
    brainstormActId: null,
    brainstormThreadId: null,
    brainstormLoading: false,
    brainstormStatus: '',
    brainstormProgress: 0,
    brainstormResult: null,
    _brainstormJobId: null,
    _brainstormPollTimer: null,

    // KI: Beat-Verankerung (Ist-Index gegen den Buchtext, kein callAI). Treibt das
    // Drift-Badge pro Beat. `beatAnchorStale` kommt aus dem /plot-Payload (Beats
    // seit letztem Anchor-Lauf geändert → „Verankerung aktualisieren" anbieten).
    anchorLoading: false,
    anchorStatus: '',
    anchorProgress: 0,
    beatAnchorStale: false,
    // `beatAnchor`-Block des /plot-Payloads (stale, ggf. ranAt). Speist zusammen
    // mit den Beats beatAnchorKnown(): ohne je gelaufenen Anchor kein rotes 'drift'.
    beatAnchorInfo: null,
    _anchorJobId: null,
    _anchorPollTimer: null,

    // KI: Consistency
    consistencyLoading: false,
    consistencyStatus: '',
    consistencyProgress: 0,
    consistencyResult: null,
    selectedKonfliktIdx: null,
    _consistencyJobId: null,
    _consistencyPollTimer: null,

    // Konsistenz-Prüfungs-Historie (persistierte Läufe pro Buch). Klick auf einen
    // Eintrag lädt sein Result in das bestehende Consistency-Panel (selectedRunId).
    // Zeit-Messung (GET /plot/time-check) — deterministisch, mit jedem Board-Load.
    timeChecks: [],
    // Zeitvorschläge aus dem Text (GET /plot/zeit-vorschlaege) — mit der Zeit-Messung nachgeladen.
    zeitVorschlaege: [],
    // Steckbrief-Geburtsjahre (fig_id → Jahr) aus GET /plot — Alters-Chip an der Karte.
    geburtsjahre: {},
    geburtsjahrAusText: [],
    zeitVorschlagSel: {},   // beat_id → übernehmen? (Durchsicht, plot-zeit-review.html)
    consistencyRuns: [],
    selectedRunId: null,

    // Brainstorm-Lauf-Historie (persistierte Läufe pro Buch, zusätzlich pro
    // Akt/Strang). Klick auf einen Eintrag lädt seine Vorschläge zurück in das
    // Inline-Panel des zugehörigen Akts/der Zelle (selectedBrainstormRunId).
    brainstormRuns: [],
    selectedBrainstormRunId: null,

    // Deep-Link-Ziel (#book/X/plot/<beatId>): gemerkt, bis das Board geladen ist.
    _pendingFocusBeatId: null,
    _beatSwitching: false,

    // Laufender Beat-Save (saveEditBeat) — teilt sein Ergebnis mit parallelen
    // Commit-Wegen (Klick ausserhalb + Wechsel auf anderen Beat im selben Klick).
    _beatSavePromise: null,
    // Sequenz der Board-Loads: eine überholte Antwort (Buchwechsel, Doppel-Load)
    // schreibt nicht mehr in den State.
    _boardLoadSeq: 0,
    // Mutations-Guard (book/plot/mutation.js): Nummer der laufenden Mutation
    // (nur sie gibt `busy` frei), Zähler und ein aufgeschobener stiller Reload.
    _activeMutation: null,
    _mutationSeq: 0,
    _boardWrites: 0,
    _pendingWake: false,
    // Sequenzen der Zeit-Messung und der Zeitvorschläge (überholte Antwort verwerfen).
    _timeCheckSeq: 0,
    _zeitVorschlagSeq: 0,

    _lifecycle: null,
    _draftFigMapRef: null, _draftFigMap: null, _threadMapRef: null, _threadMap: null,
    _occTriggerRect: null, _strangFrage: null, _beatMoveInFlight: false,

    // Plot-Chat: Panel neben dem Board (chat/plot-chat.js). Vorschläge des Chats
    // laufen beim Übernehmen über dieselben Mutations- und Undo-Pfade wie oben.
    ...plotChatState(),

    // Dichte-Modus, eingeklappte Akte, Menü-Fokus (book/plot/board-ui.js) und
    // Befund-Typ-Filter + angewendete Befund-Aktionen (book/plot/konflikt-actions.js).
    ...plotBoardUiState(),
    ...konfliktActionState(),

    // Reiter «Verknüpfungen»: aktiver Reiter, Pfeile, laufendes Verknüpfen.
    ...plotLinksState(),

    // Reiter «Prüfen»: aufgeklappte Prüfungen (book/plot/checks.js).
    ...checksState(),

    // «Plan gegen Text»: laufender Job (book/plot/abgleich.js).
    ...abgleichState(),
    ...candidatesState(),

    _plotRootEl: null, // Kartenwurzel (book/plot/acts.js#_plotRoot)

    init() {
      this._plotRootEl = this.$el;
      // „im Buch ausblenden" ist eine Arbeitsgewohnheit, kein Buch-Datum —
      // darum User-Pref (buch-unabhängig), nicht FILTER_SCOPES (die tragen
      // buch-skopierte Filter aus $store.catalogUi; plotFilters lebt hier in
      // der Karte). Muster wie bookStatsMetric.
      const email = Alpine.store('session').currentUser?.email;
      this.plotHideImBuch = getUserPref(email, HIDE_IM_BUCH_PREF_KEY, false) === true;
      this.plotHideVerworfen = getUserPref(email, HIDE_VERWORFEN_PREF_KEY, false) === true;
      this.plotShowArchived = getUserPref(email, SHOW_ARCHIVED_PREF_KEY, false) === true;
      this.$watch('plotShowArchived', (v) => {
        setUserPref(Alpine.store('session').currentUser?.email, SHOW_ARCHIVED_PREF_KEY, v);
        // Spalten-Set wechselt → SortableJS muss die Beat-Zellen neu binden
        // (dasselbe wie beim Akt-/Strang-CRUD, siehe die $watch auf `acts`).
        this._memos = {};
        this._scheduleReattach();
      });
      this.$watch('plotHideImBuch', (v) => {
        setUserPref(Alpine.store('session').currentUser?.email, HIDE_IM_BUCH_PREF_KEY, v);
        this._dropHiddenStatusFilter();
      });
      this.$watch('plotHideVerworfen', (v) => {
        setUserPref(Alpine.store('session').currentUser?.email, HIDE_VERWORFEN_PREF_KEY, v);
        this._dropHiddenStatusFilter();
      });
      // Auch beim Laden: der Status-Filter kommt pro Buch aus dem localStorage,
      // die Ausblend-Schalter gelten über alle Bücher.
      this.$watch('plotFilters.status', () => this._dropHiddenStatusFilter());

      this._initPlotBoardUi();

      this._lifecycle = setupCardLifecycle(this, {
        name: 'plot',
        showFlag: 'showPlotCard',
        // Poller und Laufanzeigen führt der Lifecycle, nicht resetPlot.
        jobRuns: [
          { type: 'plot-brainstorm', timer: '_brainstormPollTimer',
            idle: { brainstormLoading: false, brainstormProgress: 0, brainstormStatus: '', _brainstormJobId: null, brainstormActId: null, brainstormThreadId: null },
            attach: (job) => this._attachBrainstorm(job) },
          { type: 'plot-consistency', timer: '_consistencyPollTimer',
            idle: { consistencyLoading: false, consistencyProgress: 0, consistencyStatus: '', _consistencyJobId: null },
            attach: (job) => this._attachPlotJob('consistency', '_pollConsistency', job) },
          { type: 'beat-anchor', timer: '_anchorPollTimer',
            idle: { anchorLoading: false, anchorProgress: 0, anchorStatus: '', _anchorJobId: null },
            attach: (job) => this._attachPlotJob('anchor', '_pollBeatAnchor', job) },
          { type: 'plot-abgleich', timer: '_abgleichPollTimer',
            idle: { abgleichLoading: false, abgleichProgress: 0, abgleichStatus: '' },
            attach: (job) => this._attachPlotJob('abgleich', '_pollAbgleich', job) },
        ],
        // Sortable vor dem ersten Board-Render laden — _reattachSortables (via
        // loadBoard / $watch) bindet die Beat-Zellen, sobald window.Sortable da ist.
        onShow: async () => { await loadSortable(); return this.loadBoard(); },
        filterScopes: PLOT_FILTER_SCOPES,
        filterUsage: [{ scope: 'plotFilters', defaults: {
          plotHideImBuch: false, plotHideVerworfen: false, plotShowArchived: false, plotDensity: 'normal', konfliktTypFilter: '',
        } }],
        tabRequest: { key: CARD_REQUEST.PLOT_TAB, apply: (view) => this.setPlotView(view), current: () => this.plotView },
        onBookChanged: () => {
          this._destroySortables();
          this.resetPlot();
          this.resetPlotChat();
          changeAsides(window.__app, { type: 'chat', board: 'plot', open: false });
          const bookId = Alpine.store('nav').selectedBookId;
          if (window.__app.showPlotCard && bookId) {
            // book:changed hat den Katalog-Store geleert; der Figuren-Picker
            // braucht ihn neu (analog loadDeps beim Toggle-Open).
            if (!Alpine.store('catalog').figuren?.length) window.__app.loadFiguren(bookId);
            return this.loadBoard();
          }
        },
        onViewReset: () => {
          this._destroySortables(); this.resetPlot();
          this.resetPlotChat(); changeAsides(window.__app, { type: 'chat', board: 'plot', open: false });
        },
        onCardRefresh: () => this.loadBoard(),
        wake: () => this.loadBoard({ silent: true }),
        // Karte schliessen (anderes Feature / Home) darf keinen offenen Beat-Edit
        // hinterlassen — sonst öffnet die Karte beim nächsten Mal direkt im Beat.
        // Gespeichert wie beim Klick daneben, nie still verworfen; scheitert das
        // Speichern, bleibt der Beat mit den Eingaben offen.
        onHide: () => {
          if (this.editingBeatId == null) return;
          const beat = (this.beats || []).find(b => b.id === this.editingBeatId);
          return beat ? this.commitEditBeat(beat) : this.cancelEditBeat();
        },
      });
      this._bindPlotChatLive(this._lifecycle.signal);

      // Strukturelle Änderungen (Akt-/Strang-CRUD, Fork/Unfork, loadBoard-Reassign)
      // tauschen die Beat-Zell-Container im DOM → SortableJS muss neu binden.
      // Beat-only-Änderungen (Add/Delete/Drop) lassen die Container stehen und
      // brauchen kein Reattach. _scheduleReattach coalesct Mehrfach-Feuer pro Frame.
      this.$watch('acts', () => this._scheduleReattach());
      // Aufgeschobenen stillen Reload (Tab-Rückkehr während einer Mutation)
      // nachholen, sobald `busy` fällt — egal, welcher Pfad es gesetzt hatte.
      this.$watch('busy', (v) => { if (!v) this._flushPendingWake(); });
      this.$watch('threads', () => this._scheduleReattach());

      // Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z + Cmd/Ctrl+Y — Guards (Karte sichtbar,
      // kein Eingabefeld, kein offener Dialog) in board-history-keys.js.
      // Zusätzlich gesperrt, solange der Fokus im offenen Beat-Edit-Panel
      // steht (Combobox-Trigger, Knöpfe) oder der Entwurf Ungespeichertes trägt:
      // Undo verwürfe ihn.
      bindBoardHistoryKeys({
        isVisible: () => !!window.__app?.showPlotCard,
        isBlocked: (e) => this.editingBeatId != null
          && (!!e.target?.closest?.('.plot-beat-edit') || this.beatDirty()),
        onUndo: () => this.historyUndo(),
        onRedo: () => this.historyRedo(),
        signal: this._lifecycle.signal,
      });

      // Native Fullscreen-API: Status spiegeln (Toggle-Button + Esc-Exit).
      // $root = die Scope-Wurzel (Split .plot-split: Plot-Karte + Chat-Karte),
      // unabhängig vom Klick-Kontext.
      attachFullscreenSync({
        resolveWrap: () => this.$root,
        signal: this._lifecycle.signal,
        onChange: (active) => { this.plotFullscreen = active; },
      });

      // Deep-Link-Permalink #book/X/plot/<beatId>: Hash-Router dispatcht das Event;
      // _focusBeatById fokussiert den Beat (bzw. merkt ihn bis zum Board-Load vor).
      window.addEventListener(EVT.PLOT_FOCUS_BEAT, (e) => {
        this._focusBeatById(e.detail?.beatId);
      }, { signal: this._lifecycle.signal });

      // Cross-Feature: Navigation Werkstatt → Plot. Setzt den Werkstatt-Figur-Filter
      // (plotFilters überlebt den Board-Load, daher kein Parking nötig).
      window.addEventListener(EVT.PLOT_FILTER_DRAFT_FIGURE, (e) => {
        this.applyDraftFigureFilter(e.detail?.draftId);
      }, { signal: this._lifecycle.signal });
    },

    destroy() {
      this.closeActionMenu();
      this.cancelLink();
      this.resetPlotChat();
      this._destroySortables();
      this._detachOccPopoverListeners?.();
      this._lifecycle?.destroy();
    },

    ...plotMethods,
    ...actionMenuMethods,
    ...ideenBacklinkMethods,
    ...plotChatMethods,
  }));
}
