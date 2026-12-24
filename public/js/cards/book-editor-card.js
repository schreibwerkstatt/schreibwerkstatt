// Alpine.data('bookEditorCard') — Bucheditor (Facade).
//
// Rendert alle Kapitel + Seiten eines Buchs in Lesereihenfolge als Sequenz
// separater contenteditable-Blöcke. Hier liegen State, Lifecycle, Laden und
// die Block-Interaktion; die Fachteile in cards/book-editor/:
//   save.js    — Save-Queue, Konflikte, Status-Ableitung
//   find.js    — Find/Replace über den ganzen Stream
//   replace-preview.js — «Alle ersetzen» mit Vorschau, Einstieg von aussen
//   outline.js — Inhaltsverzeichnis + IntersectionObserver
//   history.js — Undo/Redo pro Seite (eigener Verlauf statt Browser-Stack)
//   head.js    — Titel-Kopf je Beitrag (publizistische Bücher)
//   blocks.js  — Blockliste, ohne Netz aus dem Content-Cache
//   drafts.js  — lokale Entwürfe, Live-Markierung, Online-Retry
//   activation.js — Render-Sync der Blöcke, Klick-aktiviert-Block
//   stash.js   — Ablage (docs/ablage.md); relocate.js — Text nach Teilen/Zusammenführen anderswo
// Kommentar-Leiste: editor/book-editor-comments.js.
//
// Click-aktiviert-Block: Default contenteditable=false; Klick setzt aktive
// pageId, Caret aus Mousedown-Position. Verlassen flusht Save bei dirty.

import { setupCardLifecycle } from './card-lifecycle.js';
import { attachFullscreenSync, toggleWrapFullscreen } from '../fullscreen.js';
import { bookEditorCommentsMethods } from '../editor/book-editor-comments.js';
import { bookEditorFindMethods, clearHighlights } from './book-editor/find.js';
import { bookEditorReplacePreviewMethods, replacePreviewState } from './book-editor/replace-preview.js';
import { bookEditorOutlineMethods, buildOutlineNodes } from './book-editor/outline.js';
import { bookEditorSaveMethods } from './book-editor/save.js';
import { bookEditorConflictMethods } from './book-editor/conflict.js';
import { bookEditorHistoryMethods } from './book-editor/history.js';
import { bookEditorHeadMethods } from './book-editor/head.js';
import { bookEditorDraftMethods } from './book-editor/drafts.js';
import { bookEditorActivationMethods } from './book-editor/activation.js';
import { bookEditorRemoteMethods, clearRemotePending } from './book-editor/remote.js';
import { bookEditorRelocateMethods } from './book-editor/relocate.js';
import { bookEditorStructureMethods } from './book-editor/structure.js';
import { bookEditorStashMethods } from './book-editor/stash.js';
import { buildBlocksFromPages, fetchBookContents } from './book-editor/blocks.js';
import { draftsLoaded } from '../editor/draft-storage.js';
import { createAutosaveTimers } from '../editor/shared/autosave.js';
import { createTimerBag } from '../editor/shared/timers.js';
import { EVT } from '../events.js';
import { tErrorRaw } from '../i18n.js';
import { isSaveShortcut } from '../utils.js';
import { registerBusySource } from '../app/boot/update-policy.js';
import { memoMethods } from './card-memo.js';
import { setPanelOpen } from '../usage-sessions.js';

// Re-Export für Tests/Konsumenten: die Facade ist der Einstieg.
export { applySaveOutcome } from './book-editor/save.js';
export { buildBlocksFromPages };

// Zustand, der an ein Buch bzw. eine Ansicht gebunden ist. EINE Deklaration für
// Initial-State und `resetState` des Lifecycles — zwei Listen driften sonst
// auseinander (neues Feld im Init vergessen → überlebt den Buchwechsel).
// Bewusst NICHT dabei: Präferenzen, die über den Buchwechsel hinaus gelten
// (outlineOpen, findCaseSensitive/-WholeWord, bookEditorFullscreen).
const sessionState = () => ({
  blocks: [],
  loading: false,
  loadError: '',
  offlineSource: false,   // Stream aus dem Content-Cache (kein Netz), drafts.js
  activePageId: null,
  saveQueue: [],
  conflictResolution: null, // Auflösungs-Modal (book-editor/conflict.js)
  saveAllRunning: false,
  // Pages, die der laufende Save-All-Durchgang abarbeitet — Quelle für die
  // Fortschrittsanzeige (siehe saveAllTotal/saveAllDone).
  saveAllIds: [],

  findOpen: false,
  findTerm: '',
  findReplace: '',
  findMatches: [],
  findIndex: -1,
  // Vorschau vor «Alle ersetzen» samt Auswahl und Listenfenster.
  ...replacePreviewState(),

  // Outline (Inhaltsverzeichnis): aktuell sichtbarer Page-Block via
  // IntersectionObserver. collapsedChapters: Set<chapterId> für eingeklappte
  // Kapitel-Gruppen.
  visiblePageId: null,
  // Per Klick im Inhaltsverzeichnis angesprungener Abschnitt: bleibt markiert
  // bis zur nächsten eigenen Eingabe — ein kurzer letzter Abschnitt erreicht die
  // Oberkante nie, und der Vorgänger darüber gewänne sonst die Markierung.
  outlinePinnedPageId: null,
  collapsedChapters: {},

  // Kommentar-Leiste (verankerte Leser-Kommentare des ganzen Buchs) —
  // Methoden in editor/book-editor-comments.js.
  bookComments: [],
  commentThreads: [],
  commentGeneralThreads: [],
  commentSelectedRootId: null,
  commentReplyDrafts: {},
  commentSavingReply: {},
  commentSavingResolve: {},
  commentRailVisible: false,
  // Triage-Filter: 'all' | 'open' | 'resolved' + Reviewer-Name ('' = alle).
  commentFilterStatus: 'all',
  commentFilterReviewer: '',
  // Threads des Buchs ohne Filter: alle bzw. nicht erledigte (Knopf + Badge).
  commentTotalCount: 0,
  commentOpenCount: 0,
  commentStackHeight: 0,
  // Platz-Modus der Leiste im Pane: 'full' | 'no-outline' | 'flat'
  // (editor/book-editor-comments.js#paneMode). _outlineForced: User hat die
  // gewichene Outline zurückgeholt → Leiste flach statt Outline weg.
  commentPaneMode: 'full',
  _outlineForced: false,   // Höhe des verankerten Karten-Stapels (px), treibt --comments-stack-height
  _pendingGotoToken: null,
  heads: {},   // page_id → { dachzeile, titel, lead } (book-editor/head.js)
  headInputs: {}, // 'pageId|feld' → eigene, noch unbestätigte Kopf-Eingabe (head.js)

  // Gliederung gegen den Seitenbaum (book-editor/structure.js): geladenes Buch,
  // Kapitel-Liste der Lade-Antwort, Vergleich möglich (Stream vollständig) und
  // ob der Baum inzwischen anders aussieht (Hinweisleiste «Neu laden»).
  _loadedBookId: null,
  _chapters: [],
  _structureComparable: false,
  _navKeyAtLoad: null,
  structureStale: false,
  _namesRev: 0,   // Blockname nachgezogen (structure.js#_syncBlockName) → Inhaltsverzeichnis neu
  _memos: {},
});

export function registerBookEditorCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('bookEditorCard', () => ({
    ...sessionState(),

    // Persistente Präferenzen (überleben Buch-/View-Wechsel).
    outlineOpen: true,
    findCaseSensitive: false,
    findWholeWord: false,
    findNameForms: false,     // Ganzwort + Genitiv (Annas, Hans’), Ersetzen passt die Endung an
    // Native-Fullscreen-Status (gespiegelt vom fullscreenchange-Listener) — mehr
    // Platz für den Manuskript-Stream. Toggle in toggleBookEditorFullscreen.
    bookEditorFullscreen: false,
    // Ablage-Panel in der rechten Spalte (book-editor/stash.js), Mutex mit
    // der Kommentar-Leiste; stashSelTick zählt selectionchange (Kopf-Knopf).
    ablageOpen: false,
    stashSelTick: 0,
    _stashBusy: false,

    // Interna ohne Reset-Bedarf: Timer-/Observer-Handles, Re-Entry-Guards.
    _autosave: null,          // createAutosaveTimers, Key = pageId
    _savedFlash: null,        // createTimerBag, nullt savedAt nach SAVED_FLASH_MS
    _queueRun: null,          // Promise des laufenden Queue-Durchlaufs
    _findResume: null,        // Find-Position über ein Neuladen (find.js#_captureFindResume)
    _loadToken: 0,            // Re-Entry-Guard gegen überholende _load-Responses
    _pendingMousedown: null,
    _findRecomputeTimer: null,
    _findRefreshTimer: null,  // Treffer nach Änderungen von aussen nachziehen (find.js#_scheduleFindRefresh)
    _findAnchor: null,       // Caret beim Öffnen der Suche (book-editor/find.js)
    _switching: false,        // Buch-/Ansichtswechsel läuft (_resetSession) — kein Bearbeiten
    _switchRuns: 0,           // laufende _resetSession-Durchgänge (Sperre fällt beim letzten)
    _lastInputAt: 0,          // letzte Eingabe im aktiven Block (activation.js)
    _conflictDeferTimer: null, // Konflikt-Modal wartet die Tipp-Pause ab (conflict.js)
    _outlineObserver: null,
    _outlineUnpinCtrl: null,  // Listener, die den Inhaltsverzeichnis-Pin lösen (outline.js#scrollToBlock)
    _diagramObserver: null,   // Diagramme erst nahe dem Sichtbereich rendern (activation.js)
    _commentLoadingBookId: null,
    _commentRecomputeRaf: null,
    _commentLayoutRaf: null,
    _commentResizeObs: null,
    _commentObserved: null,
    _commentResizeHandler: null,
    _lifecycle: null,
    // Undo/Redo-Verläufe pro Seite + Hilfsfelder: cards/book-editor/history.js.
    _histories: null,
    _histTick: 0,
    _histCaptureEl: null,
    _histCapturePageId: null,
    // Entwürfe + Online-Retry (book-editor/drafts.js); _serverProbe: Re-Entry-Guard, _elsewhereWarned: schon gewarnte Abschnitte.
    _draftTimers: null, _offlineRetryTimer: null, _offlineRetryMs: 0, _serverProbe: false, _elsewhereWarned: null,

    init() {
      this._autosave = createAutosaveTimers((pageId) => this._enqueueSave(pageId));
      // Ablage-Panel (ablage-card.js#HOSTS.bookEditor) erreicht die Karte hierüber.
      window.__bookEditorCard = this;
      // Nutzungs-Event `panel.*` (usage-sessions.js): Suchleiste sichtbar.
      this.$watch(() => !!(this.findOpen && window.__app?.showBookEditorCard), (on) => setPanelOpen('find', on, 'book'));
      this._savedFlash = createTimerBag();

      this._lifecycle = setupCardLifecycle(this, {
        name: 'bookEditor',
        showFlag: 'showBookEditorCard',
        timerKeys: [],
        // Gleiches Buch wieder eingeblendet: warm bleiben (structure.js#_open).
        load: () => this._open(Alpine.store('nav').selectedBookId),
        // Tab-Rueckkehr: kein Neuaufbau — er schloesse den aktiven Block, verwuerfe
        // Undo-Verlauf und Scrollposition. Fremde Saves meldet der Stream selbst.
        wake: 'skip',
        // Eigene Reset-Pfade statt `resetState`: ein sofortiges `blocks = []`
        // verwürfe ungespeicherte Blöcke im Autosave-Fenster (siehe
        // _resetSession).
        onBookChanged: () => this._resetSession({ reload: true }),
        onViewReset: () => this._resetSession({ reload: false }),
        // Karte zu: Ungespeichertes jetzt speichern, nicht erst nach dem Autosave-
        // Fenster — der User hat den Bucheditor verlassen.
        onHide: () => { this._saveDirtyNow(); },
      });

      // Vertikale Verankerung der Kommentar-Karten: Observer für Stream-Reflow +
      // Viewport-Resize (Re-Layout). Methoden in editor/book-editor-comments.js.
      this._initCommentLayout();
      this._initDrafts(this._lifecycle.signal);

      window.addEventListener('beforeunload', (e) => {
        if (this._hasUnsaved()) {
          e.preventDefault();
          e.returnValue = '';
        }
      }, { signal: this._lifecycle.signal });
      // Gleiche Aussage für die Update-Politik: kein Generationswechsel über
      // ungespeicherte Blöcke hinweg (app/boot/update-policy.js#isBusy).
      const unregisterBusy = registerBusySource(() => this._hasUnsaved());
      this._lifecycle.signal.addEventListener('abort', unregisterBusy, { once: true });

      // Schreibzeit (book/writing-time.js) zählt im Bucheditor nur, solange ein
      // Abschnitt aktiviert ist — Lesen und Scrollen im Stream ist kein Schreiben.
      // Eigener Watcher (kein Show-Hook): er hängt zusätzlich am aktiven Abschnitt.
      this.$watch(() => !!window.__app?.showBookEditorCard && this.activePageId != null, (writing) => {
        if (window.__app) window.__app.bookEditorWriting = writing;
      });

      // Cmd/Ctrl+F-Routing via editor-find-card: dispatcht hierher, wenn die
      // Karte sichtbar ist.
      window.addEventListener(EVT.BOOK_EDITOR_OPEN_FIND, () => {
        if (window.__app?.showBookEditorCard) this.openFind();
      }, { signal: this._lifecycle.signal });

      // Vorbelegtes Suchen/Ersetzen von aussen (Figurenkarte nach dem
      // Umbenennen): öffnet die Vorschau, sobald der Stream steht.
      window.addEventListener(EVT.BOOK_EDITOR_FIND_REPLACE, (e) => {
        this.startFindReplace(e.detail || {});
      }, { signal: this._lifecycle.signal });

      // Seitenbaum vor dem Zusammenführen (tree-context-menu.js): trägt ein
      // Block der beiden Abschnitte ungespeicherte Änderungen, nähme der
      // Server-Merge die alte Fassung — der Block stünde danach als «anderswo
      // gelöscht» bzw. im Konflikt. Auch bei ausgeblendeter Karte.
      window.addEventListener(EVT.PAGES_UNSAVED_QUERY, (e) => {
        const ids = new Set((e.detail?.ids || []).map(Number));
        if (this.blocks.some(b => b.kind === 'page' && ids.has(Number(b.pageId)) && !b.deleted
          && (b.dirty || b.saving || b.conflict || b.offline))) e.detail.held = true;
      }, { signal: this._lifecycle.signal });

      // Schreibsprint endet: ungespeicherte Blöcke jetzt speichern statt im
      // Autosave-Fenster — der Server zählt die Sprint-Bilanz aus Revisionen.
      // Auch bei ausgeblendeter Karte.
      window.addEventListener(EVT.SPRINT_FLUSH, (e) => {
        this._saveDirtyNow();
        if (this._queueRun) e.detail?.waits?.push(this._queueRun);
      }, { signal: this._lifecycle.signal });

      // Sprung aus der „Geteilte Links"-Karte (Buch-/Kapitel-Share): zur
      // kommentierten Stelle im Stream + Thread in der Leiste öffnen.
      window.addEventListener(EVT.BOOK_EDITOR_GOTO_COMMENT, (e) => {
        this.commentRailVisible = true;
        this.ablageOpen = false;
        this._railResetFilter();
        this._pendingGotoToken = e.detail?.token || null;
        if (this.blocks.length) this._scheduleCommentRecompute();
      }, { signal: this._lifecycle.signal });

      // Kommentare live: die Collab-Schicht meldet geänderte Share-Link-
      // Kommentare des Buchs (app/app-collab-stream.js#_onShareCommentsChanged).
      // Fremde Saves (anderer User/Gerät/Tab): unveränderte Blöcke ziehen nach
      // (book-editor/remote.js).
      // Gelöschte Abschnitte fallen aus dem Stream bzw. bleiben mit eigener
      // Änderung als «anderswo gelöscht» stehen (book-editor/structure.js).
      window.addEventListener(EVT.PAGE_REMOTE_CHANGED, (e) => {
        if (!e.detail?.pageId) return;
        if (e.detail.kind === 'delete') { this._onPageGone(e.detail.pageId); return; }
        this._pullRemoteBlock(e.detail.pageId);
      }, { signal: this._lifecycle.signal });
      // Eigene Löschung (Sidebar, Buchorganizer) und fremde über die Collab-
      // Schicht laufen beide über tree/build.js#_removePageFromTree.
      window.addEventListener(EVT.PAGE_REMOVED, (e) => {
        if (e.detail?.pageId != null) this._onPageGone(e.detail.pageId);
      }, { signal: this._lifecycle.signal });
      this._initStructureWatch();
      window.addEventListener(EVT.SHARE_COMMENTS_CHANGED, (e) => {
        if (e.detail?.from === 'bookeditor') return; // eigenes Echo
        if (this.loading || !this.blocks.length) return;
        this._loadBookComments();
      }, { signal: this._lifecycle.signal });

      // Klick ausserhalb des offenen Threads (Manuskript-Stream, Chrome) schliesst
      // ihn wieder; Klicks in der Leiste oder auf eine markierte Stelle bleiben aktiv.
      document.addEventListener('click', (e) => this._railDeselectOutside(e), { signal: this._lifecycle.signal });
      // «In Ablage verschieben» folgt der Markierung im aktiven Abschnitt.
      document.addEventListener('selectionchange', () => {
        if (this.activePageId == null) return;
        this.stashSelTick++;
        this._rememberStashCaret();
      }, { signal: this._lifecycle.signal });

      // Native Fullscreen-API: Status spiegeln (Toggle-Button + Esc-Exit).
      // $root = die Karten-Wurzel (.card--bookeditor), unabhängig vom Klick-Kontext.
      attachFullscreenSync({
        resolveWrap: () => this.$root,
        signal: this._lifecycle.signal,
        onChange: (active) => { this.bookEditorFullscreen = active; },
      });
    },

    destroy() {
      if (window.__app) window.__app.bookEditorWriting = false;
      if (window.__bookEditorCard === this) window.__bookEditorCard = null;
      this._autosave?.clearAll();
      this._savedFlash?.clearAll();
      this._clearFindTimers();
      this._clearConflictDefer();
      this._teardownOutlineObserver();
      this._teardownDiagramObserver();
      this._railCancelSchedule();
      this._teardownCommentLayout();
      this._clearCommentHL();
      clearHighlights();
      this._historyDropAll();
      this._lifecycle?.destroy();
    },

    // ── Buch-/Ansichtswechsel ──────────────────────────────────────────────
    // `book:changed` / `view:reset`: erst die ungespeicherten Blöcke des alten
    // Buchs speichern, DANN den Session-State verwerfen. Die Save-Queue arbeitet
    // auf den Block-Objekten; ein vorgezogenes `blocks = []` liesse
    // `_blockById` null liefern und die Änderungen im Autosave-Fenster gingen
    // still verloren. Gesichert wird über den Snapshot der Block-Objekte, nicht
    // über `saveQueue`-IDs — ein paralleles `_load` darf `blocks` inzwischen
    // ersetzt haben.
    async _resetSession({ reload }) {
      const token = ++this._loadToken;   // überholt ein laufendes _load
      // Offene Titel-Köpfe mitnehmen — vor der Sperre, headSave prüft _canEdit.
      const heads = this._headSavePending();
      // Während des Sicherns nicht weiter bearbeiten: der Stream zeigt noch das
      // alte Buch, und was jetzt getippt würde, fehlte in der Bilanz unten.
      // Eigener Zähler statt `_loadToken`: ein `_load` (Karte wieder geöffnet,
      // `card:refresh`) überholt den Lade-Token, ist aber kein Wechsel — hinge
      // die Sperre am Token, bliebe sie dann für immer stehen.
      this._switchRuns++;
      this._switching = true;
      this._deactivateBlock();
      let lost;
      try {
        lost = await this._settleBlocks();
        await heads;
      } finally {
        if (--this._switchRuns === 0) this._switching = false;
      }
      this._reportLost(lost);
      // Neuerer Wechsel während des Speicherns: der räumt selbst ab.
      if (token !== this._loadToken) return;
      this._wipeSession();
      if (!reload) return;
      if (!window.__app?.showBookEditorCard) return;
      const bookId = Alpine.store('nav').selectedBookId;
      if (bookId) await this._load(bookId);
    },

    // Session-State des geladenen Buchs verwerfen: Timer, Observer, Markierungen,
    // Verläufe und alle Felder aus `sessionState()`. Für Buch-/Ansichtswechsel
    // und für ein `_load`, das ein anderes Buch lädt als das geladene.
    _wipeSession() {
      this._autosave.clearAll();
      this._savedFlash.clearAll();
      this._clearFindTimers();
      this._clearConflictDefer();
      this._teardownOutlineObserver();
      this._teardownDiagramObserver();
      clearHighlights();
      this._clearCommentHL();
      this._railCancelSchedule();
      this._railInvalidateLoad();
      this._historyDropAll();
      Object.assign(this, sessionState());
    },

    // Bilanz nach `_settleBlocks`: ungespeichert, aber als Entwurf gesichert →
    // Hinweis (die Outbox sendet nach); nicht einmal lokal gesichert → Warnung.
    _reportLost(lost) {
      if (!lost.length) return;
      const unsafe = lost.filter(b => b.draftFailed).length;
      const app = window.__app;
      app?.setStatus?.(unsafe ? app.t('bookEditor.unsavedOnSwitch', { n: unsafe }) : app.t('bookEditor.keptAsDraft', { n: lost.length }), !!unsafe, 8000);
    },

    // Ungespeicherte/laufende Blöcke zu Ende bringen, bevor `blocks` ersetzt
    // wird: ausstehende Entwürfe schreiben, laufenden Save abwarten, Dirty
    // speichern. Liefert die Blöcke, die dirty geblieben sind (als Entwurf
    // gesichert, die Outbox sendet nach). Gemeinsam für Buch-/Ansichtswechsel
    // und Neuladen (Re-Klick auf die offene Karte).
    //
    // Offline-Blöcke laufen hier NICHT noch einmal: ihr letzter Save scheiterte
    // am Netz, ihr Stand liegt als Entwurf, und Online-Retry bzw. Outbox senden
    // nach. Ein erneuter Versuch hielte den Wechsel bei hängendem Server je
    // Block bis zu den Timeouts von Pre-Check und PUT fest (30 s + 90 s), und
    // `_switching` sperrte so lange das Bearbeiten.
    async _settleBlocks() {
      this._autosave.clearAll();
      this._flushBlockDrafts();
      const pending = this.blocks.filter(b => b.kind === 'page' && (b.dirty || b.saving));
      if (!pending.length) return [];
      if (this._queueRun) { try { await this._queueRun; } catch { /* Fehler steht am Block */ } }
      for (const b of pending) {
        if (b.dirty && !b.saving && !b.conflict && !b.offline && !b.deleted) await this._saveBlock(b);
      }
      return pending.filter(b => b.dirty);
    },

    // ── Laden ──────────────────────────────────────────────────────────────
    // `data`: schon geholte Antwort (Server-Probe nach einem Offline-Laden,
    // drafts.js#_reloadIfServerBack) — das Buch nicht ein zweites Mal laden.
    async _load(bookId, { data: prefetched = null } = {}) {
      if (!bookId) return;
      // Buchwechsel und showFlag-Watch können beide laden; ohne Token gewinnt
      // die langsamere Response und schreibt das alte Buch in die Karte.
      const token = ++this._loadToken;
      const sameBook = this._loadedBookId != null && String(this._loadedBookId) === String(bookId);
      // Neuladen über laufender Arbeit (Re-Klick, `card:refresh`, «Neu laden»):
      // erst sichern. Sonst liefe ein Save auf verwaisten Block-Objekten weiter,
      // und ein ausstehender Entwurf landete nach dem Neuaufbau.
      if (this.blocks.some(b => b.kind === 'page' && (b.dirty || b.saving))) {
        const lost = await this._settleBlocks();
        if (token !== this._loadToken) return;
        // Weder gespeichert noch lokal gesichert: ein Neuaufbau desselben Buchs
        // verwürfe den Text endgültig — dann lieber nicht neu laden.
        const unsafe = lost.filter(b => b.draftFailed).length;
        if (sameBook && unsafe) {
          const app = window.__app;
          app?.setStatus?.(app.tn('bookEditor.reloadBlocked', unsafe), true, 10000);
          return;
        }
        this._reportLost(lost);
      }
      // Anderes Buch als das geladene: hat dieses `_load` einen Buchwechsel
      // überholt (`_resetSession` räumt dann nicht mehr ab), stünde sonst
      // Session-State des alten Buchs weiter da — offenes Konflikt-Modal,
      // Kommentar-Auswahl, eingeklappte Kapitel.
      if (this._loadedBookId != null && !sameBook) {
        const keep = { findOpen: this.findOpen, findTerm: this.findTerm, findReplace: this.findReplace, _pendingReplacePreview: this._pendingReplacePreview };
        this._wipeSession();
        Object.assign(this, keep);
      }
      // Gleiches Buch neu aufgebaut: der Abschnitt oben im Bild bleibt, wo er war.
      const scrollAnchor = sameBook ? this._captureScrollAnchor() : null;
      this._autosave.clearAll();
      this._savedFlash.clearAll();
      this._clearConflictDefer();
      this._clearFindTimers();
      this.loading = true;
      clearRemotePending();   // was bis hier gemeldet wurde, bringt dieser Read mit
      this.loadError = '';
      this.blocks = [];
      this.activePageId = null;
      this._historyDropAll();
      this._teardownDiagramObserver();
      this._memos = {};
      // Treffer zeigen auf die alten Block-Knoten — nach dem Neuaufbau neu
      // suchen und beim gemerkten Treffer weitermachen.
      this._captureFindResume();
      this.closeReplacePreview();
      this.findMatches = [];
      this.findIndex = -1;
      this._findAnchor = null;
      clearHighlights();
      try {
        const data = prefetched || await fetchBookContents(bookId);
        if (token !== this._loadToken) return;
        this.blocks = buildBlocksFromPages(data.pages || [], data.chapters || null);
        this.offlineSource = !!data.offline;
        this._loadedBookId = bookId;
        this._chapters = data.chapters || [];
        // Offline-Kopie oder fehlende Abschnitte: der Stream wiche vom Baum
        // immer ab — dann nicht vergleichen.
        this._structureComparable = !data.offline && !(data.missing > 0) && Array.isArray(data.chapters);
        this.structureStale = false;
        this._navKeyAtLoad = null;
        this.loading = false;
        this._flushRemotePending();   // während des Ladens gemeldete fremde Saves
        this._restoreBlockDrafts();   // wartet nicht: Entwürfe stehen seit dem Start im Spiegel …
        // … ausser IndexedDB war langsamer als der Start-Deckel: dann nachziehen.
        draftsLoaded().then(() => { if (token === this._loadToken) this._restoreBlockDrafts({ late: true }); });
        if (data.missing > 0 || data.offline) {
          const app = window.__app;
          app?.setStatus?.(app.t(data.offline ? 'bookEditor.offlineCopy' : 'bookEditor.missingPages', { n: data.missing }), false, 5000);
        }
        // Outline-IntersectionObserver nach Render bauen + Scroll-Fade-Scrollbar
        // am Inhaltsverzeichnis (gleiches Auto-Hide-Pattern wie der Sidebar-Tree).
        this.$nextTick(() => {
          this._restoreScrollAnchor(scrollAnchor);
          this._initOutlineObserver();
          window.__app?._bindScrollFade?.(this.$root.querySelector('.book-editor-outline'));
          if (this.findOpen) this._resumeFind();
          this._consumePendingReplacePreview();
          this._checkStructure();
        });
        // Verankerte Leser-Kommentare des Buchs laden + über den Stream auflösen.
        this._loadBookComments();
        this._loadHeads(bookId, token);
      } catch (e) {
        if (token !== this._loadToken) return;
        this.loading = false;
        this.loadError = e?.body ? tErrorRaw(e.body) : window.__app?.t?.('bookEditor.loadFailed') || '';
      }
    },

    ...bookEditorCommentsMethods,
    ...bookEditorSaveMethods,
    ...bookEditorConflictMethods,
    ...bookEditorFindMethods,
    ...bookEditorReplacePreviewMethods,
    ...bookEditorOutlineMethods,
    ...bookEditorHistoryMethods,
    ...bookEditorHeadMethods,
    ...bookEditorDraftMethods,
    ...bookEditorActivationMethods,
    ...bookEditorRemoteMethods,
    ...bookEditorRelocateMethods,
    ...bookEditorStructureMethods,
    ...bookEditorStashMethods,
    // `_memo(key, deps, fn)`; Reset über this._memos = {} im Lade-Pfad.
    ...memoMethods,

    // pageId → Page-Block. Index statt blocks.find() an fünf Stellen: bei einem
    // Buch mit hunderten Blöcken läuft der Linearscan sonst auch pro Save-
    // Queue-Schritt und pro Replace-Treffer.
    _blockById(pageId) {
      return this._memo('blockIndex', [this.blocks], () => {
        const map = new Map();
        for (const b of this.blocks) if (b.kind === 'page') map.set(b.pageId, b);
        return map;
      }).get(pageId) || null;
    },

    // ── Aggregate ─────────────────────────────────────────────────────────
    // Abgeleitet statt handgepflegt: Zähler, die an sechs Stellen inkrementiert
    // und dekrementiert werden, driften irgendwann gegen die Wahrheit in
    // `blocks` (die Math.max(0, …)-Pflaster waren genau dieses Symptom).
    get dirtyCount() {
      let n = 0;
      for (const b of this.blocks) if (b.dirty) n++;
      return n;
    },

    get savingCount() {
      let n = 0;
      for (const b of this.blocks) if (b.saving) n++;
      return n;
    },

    get saveAllTotal() { return this.saveAllIds.length; },

    get saveAllDone() {
      let n = 0;
      for (const id of this.saveAllIds) if (!this._blockById(id)?.dirty) n++;
      return n;
    },

    // Save-Queue, Konflikte, Status: cards/book-editor/save.js + conflict.js.

    // ── Outline / TOC ─────────────────────────────────────────────────────
    // Gliederung aus blocks (Aufbau: book-editor/outline.js#buildOutlineNodes).
    // Memoized auf die Block-Liste — Namen/Struktur ändern sich nur beim Laden,
    // der Per-Item-Status kommt reaktiv über `outlinePageStatus`.
    get outlineNodes() {
      return this._memo('outlineNodes', [this.blocks, this._namesRev], () => buildOutlineNodes(this.blocks));
    },

    // Ungespeichert: Blöcke (dirty/speichernd) oder ein Titel-Kopf-Feld, das
    // noch nicht verlassen wurde (es speichert erst beim Blur, head.js).
    _hasUnsaved() {
      return this.dirtyCount > 0 || this.savingCount > 0 || this._headPending();
    },

    // Cmd/Ctrl+F läuft global über editor-find-card → book-editor:open-find.
    // Hier nur Cmd/Ctrl+S für Save-All — samt offenem Titel-Kopf-Feld.
    onCardKeydown(event) {
      if (isSaveShortcut(event)) {
        event.preventDefault();
        this._headFlush();
        this.saveAllDirty();
      }
    },

    // Ganze Bucheditor-Karte ins Native-Vollbild — mehr Platz für den Stream.
    // Status-Sync via fullscreenchange-Listener in init() (bookEditorFullscreen).
    async toggleBookEditorFullscreen() {
      try {
        await toggleWrapFullscreen(this.$root);
      } catch {
        const app = window.__app;
        app?.setStatus?.(app.t('bookEditor.error.fullscreen'), true, 4000);
      }
    },

  }));
}
