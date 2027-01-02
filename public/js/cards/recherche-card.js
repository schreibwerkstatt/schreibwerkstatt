// Alpine.data('rechercheCard') — Sub-Komponente der Recherche-/Wissensboard-Karte.
// Buchweit geteiltes Archiv (alle Editoren sehen dieselben Schnipsel). Eigener
// fachlicher State + Lifecycle; Root-Zugriffe via window.__app / $app.
import { changeAsides } from '../app/aside-change.js';
import { CARD_REQUEST } from './card-request.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { attachFullscreenSync } from '../fullscreen.js';
import { rechercheMethods, rechercheBulkState, rechercheCrosscheckState } from '../book/recherche.js';
import { LOAD_FAILED } from '../book/recherche/board.js';
import { ideenBacklinkMethods } from '../book/ideen-backlinks.js';
import { rechercheToSourceMethods } from '../sources/from-research.js';
import { rechercheScrapeMethods } from '../book/recherche/scrape.js';
import {
  researchChatMethods, researchProposalState, researchChangeState, researchSubmissionCardState, installResearchChatAskBridge, RESEARCH_CHAT_ASK_PENDING,
} from '../chat/research-chat.js';
import { EVT } from '../events.js';
import { emptyDraft as _emptyDraft } from '../book/recherche/shared.js';
import { rechercheInterviewMethods, rechercheInterviewState } from '../book/recherche/interview.js';
import { lsGet, lsSet } from '../safe-storage.js';
import { markJumpFilter } from '../filter-persist.js';
import { pickerPopoverState, pickerPopoverMethods } from '../picker-popover.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { boardHistoryState } from './board-history.js';
import { bindBoardHistoryKeys } from './board-history-keys.js';

// Filterleiste + Sortierung pro Buch im localStorage (siehe
// public/js/filter-persist.js). `filterLinked` ist der aus Kategorie + Ziel
// zusammengesetzte Query-Wert und wird mitgespeichert, weil `loadRecherche` ihn
// als Query-Parameter schickt — die drei Felder werden immer zusammen gesetzt.
// `resetRecherche` fasst diese Felder nicht mehr an; die Restaurierung laeuft
// im Lifecycle VOR dem Nachladen, sonst holte der Buchwechsel die ungefilterte
// Liste und der restaurierte Filter zeigte auf nichts.
const RECHERCHE_FILTER_SCOPES = [
  { scope: 'recherche', defaults: {
    filterKind: '', filterTag: '', filterLinked: '', filterLinkedKind: '',
    filterLinkedTargetId: '', filterText: '', sortBy: 'updated', showArchived: false,
    hideEingearbeitet: false, hideVerworfen: false, columnSort: {},
  }, usageSkip: ['filterLinkedKind', 'filterLinkedTargetId'] },
];

export function registerRechercheCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  // Event `research-chat:ask` (z.B. aus dem Buch-Chat) → Karte öffnen + Frage
  // vorbelegen. Global, weil die Karte lazy ist (docs/recherche-chat.md).
  installResearchChatAskBridge();
  window.Alpine.data('rechercheCard', () => ({
    items: [],

    // Ideen-Plaketten (Gegenrichtung der Ideen-Verknuepfung, read-only).
    // Map Ziel-ID → Ideen-Anrisse; geladen in loadIdeaBacklinks (non-fatal).
    ideaBacklinks: {},
    _ideaBacklinkBookId: null,
    tagPool: [],
    linkTargets: {},
    _linkTargetsBookId: null,

    // Ansicht des Boards: Liste (Bestand) oder Status-Board (Fortschritt).
    // Global im localStorage, nicht pro Buch — es ist eine Arbeitsweise, keine
    // Eigenschaft des Buchs (gleiche Wahl wie `viewMode` der Orte-Karte). Darum
    // bewusst NICHT in RECHERCHE_FILTER_SCOPES: das ist der Filter-Stand.
    viewMode: lsGet('recherche.viewMode') === 'status' ? 'status' : 'list',
    // SortableJS-Instanzen der vier Status-Spalten (recherche/status.js).
    _statusSortables: [],
    // Speicher des EINEN Memo-Helfers der Karte (_memo in recherche/status.js).
    _memos: {},
    _rechercheLoadSeq: 0,  // Lade-Token (book-guard.js#loadToken)

    // Bestand ohne Filter ({ active, archived }, GET /research/count): trennt
    // «Buch hat noch nichts» von «Filter trifft nichts» (board.js#hasBestand).
    researchTotals: null,
    // Neutraler Hinweis (z. B. «gespeichert, vom Filter ausgeblendet»).
    noticeMessage: '',
    // Fehler des offenen Formulars (Anlegen oder Bearbeiten), dort angezeigt
    // statt in der Kartenzeile oben, die bei einer tiefen Zeile ausser Sicht ist.
    formError: '',
    // Das Archiv wurde nur für einen Permalink-Sprung eingeblendet: beim
    // Zuklappen der Karte wieder aus (sonst bliebe es pro Buch gespeichert an).
    _archivedByJump: false,

    loading: false,
    // Refetch bei Filter/Sort/Suche (Daten schon vorhanden): Liste bleibt stehen
    // und wird nur gedimmt, statt aufs Skeleton umzuschalten — kein Flackern.
    refreshing: false,
    busy: false,
    errorMessage: '',

    // EIN Formular-Draft für BEIDE Wege — Anlegen (recherche-create.html,
    // Inline-Formular) und Bearbeiten teilen Felder-Fragment und diesen Draft.
    // `creating` blendet das Anlegen-Formular ein (items.js#startCreate/closeCreate).
    draft: _emptyDraft(),
    _draftBase: null,       // Stand des Fundstücks beim Öffnen des Bearbeitens
    creating: false,

    // Aufgeklappte Zeile (recherche-item-detail.html): `detailItemId` ist die
    // SSoT dafür, WELCHES Fundstück offen ist (höchstens eines, items.js#openDetail),
    // gespiegelt in #…/recherche/<itemId>. `detailEditing` schaltet darin auf das
    // Formular; Verknüpfen/Tags/Anhänge bleiben in beiden Modi bedienbar.
    detailItemId: null,
    detailEditing: false,
    // Sperre für den Klick, der das Bearbeiten öffnet (items.js#startEdit).
    _editOpening: false,

    filterKind: '',
    filterTag: '',
    filterLinked: '',
    filterLinkedKind: '',
    filterLinkedTargetId: '',
    filterText: '',
    sortBy: 'updated',
    showArchived: false,
    // Erledigte Stufen in der Liste ausblenden (board.js#listItems).
    hideEingearbeitet: false,
    hideVerworfen: false,
    // Reihenfolge je Status-Spalte: Map Stufe → { by, dir } (board-column-sort.js);
    // ohne Eintrag die per Drag gespeicherte Position. Immer als NEUES Objekt.
    columnSort: {},

    // Aktionsmenü eines Fundstücks (action-menu.js), Ziel = { ctx, id }.
    ...actionMenuState(),
    // Undo/Redo für Liste und Status-Board (Kern board-history.js, Records
    // book/recherche/history.js).
    ...boardHistoryState(),

    // Native-Fullscreen-Status (gespiegelt vom fullscreenchange-Listener) —
    // mehr Platz fürs Karten-Board. Toggle in rechercheMethods.toggleRechercheFullscreen.
    rechercheFullscreen: false,

    linkPickerItemId: null,
    linkPickerKind: 'figure',
    linkPickerTargetId: '',
    // Verknuepfen-Picker als Picker-Popover (public/js/picker-popover.js).
    ...pickerPopoverState(),

    // Laufende „Link → Quelle"-Uebernahmen, Schluessel `${item.id}:${url_id}`
    // (rechercheToSourceMethods). Reassign statt In-Place-Mutate, damit Alpine
    // die Aenderung im verschachtelten x-for sicher sieht — wie _proposalSaving.
    // Kein Eintrag in resetRecherche noetig: der finally-Block der Uebernahme
    // raeumt jeden Schluessel, hier bleibt nichts liegen.
    _toSourceBusy: {},

    // Laufende „Link scrapen"-Vorgaenge, Schluessel `${item.id}:${url_id}`
    // (rechercheScrapeMethods). Dieselbe Reassign-Regel wie _toSourceBusy: das
    // Flag wird in einem verschachtelten x-for gelesen.
    _scrapeBusy: {},

    // KI-Verknuepfungsvorschlaege laufen parallel je Fundstueck (links.js):
    // Ergebnis in suggestions[itemId], Knopfsperre in suggestRunning[itemId]
    // (Reassign), je ein Poll-Timer in _suggestTimers[itemId] — startPoll
    // bekommt die Map als ctx, der Reset stoppt alle (board.js#resetRecherche).
    suggestions: {},
    suggestRunning: {},
    _suggestTimers: {},

    // Link-Pruefung (links.js#checkLinks, Job research-link-check).
    linkCheckRunning: false,
    linkCheckStatus: '',
    _linkCheckTimer: null,

    // Deep-Link-Ziel (#book/X/recherche/<itemId>): gemerkt, bis die Liste geladen
    // ist. loadRecherche fokussiert es danach; _focusRechercheItemById in recherche.js.
    _pendingFocusItemId: null,
    // Auslöser des nächsten loadRecherche fürs Diagnose-Event `recherche.filter`
    // ('open' | 'book' | 'page-jump' | 'chapter-jump' | 'tag-chip'); null = Filterleiste.
    // loadRecherche liest und nullt ihn (board.js#_trackRechercheFilter).
    _filterVia: null,
    // Zuletzt gesendetes Event `{ sig, at }` — unterdrückt das Doppel beim Öffnen.
    _filterEventLast: null,
    // Buch, für das `items` zuletzt erfolgreich geladen wurde (board.js#_rechercheListSettled).
    _rechercheLoadedBookId: null,

    // Recherche-Chat-Panel (Claude-only, mit Web-Suche). Eigener Sub-State neben
    // dem Board; Methoden aus researchChatMethods (makeChatMethods-Factory).
    researchChatSessions: [],
    researchChatMessages: [],
    researchChatSessionId: null,
    _hitMsgId: null,           // Treffer der Verlaufssuche: Sprungziel + Hervorhebung (chat-base.js)
    researchChatInput: '',
    researchChatLoading: false,
    // Session, für die der laufende Job arbeitet (null = kein Lauf).
    researchChatRunningSessionId: null,
    researchChatProgress: 0,
    researchChatStatus: '',
    _researchChatPollTimer: null,
    _researchChatGen: 0,       // Generationszähler des Recherche-Chats (chat-base.js)

    // Laufende Speicher-Klicks der Chat-Vorschläge — Card-Level statt auf dem
    // verschachtelten proposal-Objekt, weil Mutationen am x-for-Item-Proxy nach
    // einem await nicht zuverlässig ins Template durchschlagen (Reactive-Proxy-
    // Identity). Schlüssel: `${msg.id}:${index}`. Reassign (kein In-Place-Mutate).
    // Der Gespeichert-Status selbst ist serverseitig persistiert
    // (context_info.proposals[i].saved_item_id).
    _proposalSaving: {},
    // Bearbeitungs-Entwürfe + Kontext-Chip der Vorschläge (research-chat-proposals.js).
    ...researchProposalState(),
    ...researchChangeState(),
    // ids der Einreichungen des Buchs (research-chat-submissions.js, «erneut übernehmen»).
    ...researchSubmissionCardState(),

    // Mehrfachauswahl der Liste (book/recherche/bulk.js).
    ...rechercheBulkState(),
    // Recherche-Abgleich gegen das Manuskript (book/recherche/crosscheck.js).
    ...rechercheCrosscheckState(),

    // Interview-Transkription (Slice book/recherche/interview.js): Aufnahme,
    // Wortlaut, Sprecher. Buch-skopiert, darum aus der Factory.
    ...rechercheInterviewState(),
    _ivPollTimer: null,
    _ivLoadSeq: 0,  // Lade-Token des Transkript-Slots (interview.js#ivLoadTranscript)

    _lifecycle: null,

    _rechercheRootEl: null, // Kartenwurzel, `$root` ist nach einem Umschalten der geklickten Zeile weg
    _menuFileItemId: null,  // Ziel der Datei-Wahl aus dem Aktionsmenü (recherche/media.js)

    init() {
      this._rechercheRootEl = this.$el;
      this._lifecycle = setupCardLifecycle(this, {
        name: 'recherche',
        showFlag: 'showRechercheCard',
        tabRequest: { key: CARD_REQUEST.RECHERCHE_TAB, apply: (tab) => { this.viewMode = tab; }, current: () => this.viewMode },
        // Kein resetState: onBookChanged/onViewReset ersetzen den Default-Reset,
        // der Karten-Reset liegt vollstaendig in resetRecherche (board.js).
        timerKeys: ['_researchChatPollTimer', '_ivPollTimer'],
        jobRuns: [
          { type: 'research-link-check', timer: '_linkCheckTimer', idle: { linkCheckRunning: false, linkCheckStatus: '' } },
          { type: 'research-crosscheck', timer: '_crosscheckTimer',
            idle: { crosscheckRunning: false, crosscheckItemId: null, crosscheckStatus: '' } },
        ],
        filterScopes: RECHERCHE_FILTER_SCOPES,
        // Ein Indikator-Sprung hat seinen Auslöser schon vorgemerkt (filterToLinked).
        load: async () => {
          if (!this._filterVia) this._filterVia = 'open';
          const res = await this.loadRecherche();
          await this._ensureStatusBoard();
          return res !== LOAD_FAILED;
        },
        // Tab-Rueckkehr: still; das Status-Board (Sortables) nur bei neuen Daten neu binden.
        wake: async () => {
          const res = await this.loadRecherche({ silent: true });
          if (res) await this._ensureStatusBoard();
          return res !== LOAD_FAILED;
        },
        extraListeners: [
          { type: EVT.RECHERCHE_FILTER_PAGE, handler: (e) => this.filterToLinked('page', e.detail?.pageId) },
          { type: EVT.RECHERCHE_FILTER_CHAPTER, handler: (e) => this.filterToLinked('chapter', e.detail?.chapterId) },
          // Deep-Link-Permalink #book/X/recherche/<itemId>: Hash-Router dispatcht das
          // Event; _focusRechercheItemById öffnet das Item (bzw. merkt es bis zum Load vor).
          { type: EVT.RECHERCHE_FOCUS_ITEM, handler: (e) => this._focusRechercheItemById(e.detail?.itemId) },
          // Vorbelegte Recherche-Frage (research-chat-ask.js) bei schon lebender Karte.
          { type: RESEARCH_CHAT_ASK_PENDING, handler: () => this._consumeResearchChatAsk() },
        ],
        onBookChanged: (e, ctx, root) => {
          Object.assign(this, rechercheInterviewState());
          this.resetRecherche();
          this.resetResearchChat();
          changeAsides(window.__app, { type: 'chat', board: 'recherche', open: false });
          if (root.showRechercheCard && Alpine.store('nav').selectedBookId) {
            this._filterVia = 'book';
            return this.loadRecherche().then((res) => res !== LOAD_FAILED);
          }
        },
        onViewReset: () => {
          this.resetRecherche(); this.resetResearchChat(); changeAsides(window.__app, { type: 'chat', board: 'recherche', open: false });
          Object.assign(this, rechercheInterviewState());
        },
        onHide: () => this._rechercheHidden(),
      });
      this._bindResearchChatLive(this._lifecycle.signal);

      // Ansichtswechsel: Wahl merken und die Drag-Container des Status-Boards
      // neu binden. Das Board haengt an `x-if` — vor dem Umschalten existieren
      // seine Spalten gar nicht, danach sind es frische Knoten; eine einmal
      // gebundene Instanz zeigte auf einen abgeraeumten Container.
      this.$watch('viewMode', (v) => {
        lsSet('recherche.viewMode', v === 'status' ? 'status' : 'list');
        if (v === 'status') this._closeDetailForBoard();
        this._ensureStatusBoard();
      });

      // Ziehen INNERHALB einer Spalte nur, solange sie in ihrer eigenen Position steht.
      this.$watch(() => this.columnSort, () => this._applyManualSortOption());

      // Cmd/Ctrl+Z · Cmd/Ctrl+Shift+Z · Ctrl+Y (Guards in board-history-keys.js);
      // gesperrt, solange der Fokus im offenen Bearbeiten- oder Anlegen-Formular steht.
      bindBoardHistoryKeys({
        isVisible: () => !!window.__app?.showRechercheCard,
        isBlocked: (e) => (this.detailEditing || this.creating) && !!e.target?.closest?.('.research-detail, .recherche-create'),
        onUndo: () => this.historyUndo(),
        onRedo: () => this.historyRedo(),
        signal: this._lifecycle.signal,
      });

      // Frage, die vor dem Mount der (lazy) Karte ankam, jetzt abholen.
      this._consumeResearchChatAsk();

      // Native Fullscreen-API: Status spiegeln (Toggle-Button + Esc-Exit).
      // $root = die Scope-Wurzel (.recherche-split: Karte + Chat-Leiste), unabhängig vom Klick-Kontext.
      attachFullscreenSync({
        resolveWrap: () => this.$root,
        signal: this._lifecycle.signal,
        onChange: (active) => { this.rechercheFullscreen = active; },
      });
    },

    // Karte zugeklappt (Exklusivität, Seitenwechsel, Hash-Navigation): offene
    // Zeile zuklappen, das Anlegen-Formular verwerfen — beim nächsten Öffnen
    // startet die Karte mit der Liste, nicht mit einem alten Formular.
    _rechercheHidden() {
      // Offenes Bearbeiten nicht still verwerfen: speichern (best effort).
      if (this.detailEditing && this.detailItemId != null) {
        const prev = (this.items || []).find(i => i.id === this.detailItemId);
        if (prev) this.commitEdit(prev);
      }
      if (this._archivedByJump) { this._archivedByJump = false; this.showArchived = false; }
      this.closeDetail();
      this.closeCreate();
      // Zugeklappte Karte haelt keine Drag-Container: das Board wird beim
      // naechsten Oeffnen ueber den Lifecycle-Load neu gebunden.
      this._destroyStatusSortables();
    },

    destroy() {
      this._stopSuggestPolls();
      this._destroyStatusSortables();
      this.closeActionMenu();
      this._lifecycle?.destroy();
    },

    // Deep-Link-Item (#book/X/recherche/<itemId>) öffnen: Schnipsel suchen →
    // Zeile aufklappen (LESEN, nicht Bearbeiten — ein geteilter Link soll zeigen,
    // nicht in ein Formular führen), ihren Kopf oben ins Bild holen und kurz
    // hervorheben. openDetail wechselt aus dem Status-Board in die Liste.
    // Noch nicht geladene Liste → ID merken, loadRecherche ruft uns danach erneut
    // auf (analog _focusBeatById in der Plot-Werkstatt). Ist die Liste geladen und
    // das Fundstück fehlt, liegt es meist hinter dem Filter: Filter zurücksetzen
    // (clearFilters lädt neu und ruft uns am Ende wieder), danach öffnen; fehlt es
    // dann noch, das Archiv einblenden. Fehlt es auch dort, ist der Wunsch nicht
    // auflösbar und wird verworfen. Ohne ID (Zurück auf die Liste) klappt die
    // offene Zeile zu; ungespeicherte Eingaben hat der Hash-Router da schon
    // geklärt (unsaved.js).
    _focusRechercheItemById(rawId) {
      this._pendingFocusItemId = null;
      if (rawId == null) { if (this.detailItemId != null) this.closeDetail(); return; }
      const id = parseInt(rawId, 10);
      // Verworfener Sprung: der Router hat die ID schon in den Store gelegt
      // (apply.js) — zurück auf die Zeile, die wirklich offen ist, sonst bliebe
      // sie als toter Permalink in der URL.
      const restoreNav = () => {
        const nav = window.Alpine?.store('nav');
        if (nav) nav.rechercheItemId = this.detailItemId ?? null;
      };
      const drop = () => {
        restoreNav();
        // Nach einem gescheiterten Laden ist nicht belegt, dass es fehlt.
        window.__app?._hashEntryGone?.('recherche', rawId, { notify: !this.errorMessage });
      };
      if (!Number.isInteger(id)) return drop();
      const item = (this.items || []).find(i => i.id === id);
      if (!item) {
        if (!this._rechercheListSettled()) { this._pendingFocusItemId = id; return; }
        if (this._rechercheFiltersActive()) {
          this._pendingFocusItemId = id;
          this.clearFilters();
          markJumpFilter('recherche', this);
          return;
        }
        // Letzte Stufe: archivierte Fundstücke blendet die Liste ohne Archiv aus.
        // Danach ist der Wunsch entweder auflösbar oder wird verworfen (kein Loop:
        // mit Archiv und ohne Filter greift keine der Stufen mehr).
        if (!this.showArchived) {
          this._pendingFocusItemId = id;
          this.showArchived = true;
          this._archivedByJump = true;
          this.loadRecherche();
          return;
        }
        return drop();
      }
      Promise.resolve(this.openDetail(item)).then(() => {
        if (this.detailItemId === id) this._flashResearchRow(id);
        else if (String(window.Alpine?.store('nav')?.rechercheItemId) === String(id)) restoreNav();
      });
    },

    ...rechercheMethods,

    ...rechercheInterviewMethods,
    ...rechercheToSourceMethods,
    ...rechercheScrapeMethods,
    ...researchChatMethods,
    ...ideenBacklinkMethods,
    ...pickerPopoverMethods,
    ...actionMenuMethods,
  }));
}
