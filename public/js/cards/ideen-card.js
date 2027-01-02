// Alpine.data('ideenCard') — Sub-Komponente für Seiten- ODER Kapitel-Ideen.
// Scope-Switch via $app.ideenScope ('page'|'chapter'); $app.ideenChapterId
// nur in 'chapter'-Modus gesetzt. Lebt parallel zum Editor bzw. neben der
// Kapitelreview-Karte (kein _closeOtherMainCards).

import { ideenMethods } from '../book/ideen.js';
import { ideenDndMethods } from '../book/ideen-dnd.js';
import { ideenLinkMethods } from '../book/ideen-links.js';
import { ideenCheckState, ideenCheckMethods } from '../book/ideen-check.js';
import { pickerPopoverState, pickerPopoverMethods } from '../picker-popover.js';
import { actionMenuState, actionMenuMethods } from '../action-menu.js';
import { setupCardLifecycle } from './card-lifecycle.js';
import { IDEE_STATUSES } from '../book/ideen-shared.js';
import { EVT } from '../events.js';
import { takeCardRequest, CARD_REQUEST } from './card-request.js';
import { applyQuoteToInput } from '../editor/aside-hotkeys.js';
import { collapseSpace } from '../book/idee-passage.js';
import { jumpToRow } from '../utils/scroll-when-ready.js';
import { isSelectedBook } from './book-guard.js';
import { takeAsideRestore } from '../app/page-view-memory.js';
import { asideModule } from '../app/aside-modules.js';
import { focusMovedDuring } from '../utils/focus-when-visible.js';

export function registerIdeenCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('ideenCard', () => ({
    ideen: [],
    // Aktive Stufen des Buches (book_settings.ideen_stages), je Buch einmal
    // geladen (_loadStages in book/ideen.js).
    stages: [...IDEE_STATUSES],
    _stagesBookId: null,
    newContent: '',
    // Textstellen zu den Zitaten im Entwurf [{ text, passage, pageId }] (book/ideen.js#_passageOfDraft).
    _draftPassages: [],
    editingId: null,
    editingDraft: '',
    movingId: null,
    moveTargetId: '',

    // Verknuepfungs-Picker (ideen-links.js, geteilt mit dem Ideen-Board).
    linkTargets: {},
    _linkTargetsBookId: null,
    linkPickerIdeeId: null,
    linkPickerKind: 'research',
    linkPickerTargetId: '',
    // Geometrie der Ideen-Popover (Verknuepfen, Verschieben/Zuordnen —
    // picker-popover.js).
    ...pickerPopoverState(),
    // Aktionsmenü einer Idee (action-menu.js), Ziel = Ideen-ID.
    ...actionMenuState(),
    // Auto-Erledigt-Check: Hinweise verwerfen, von Hand prüfen (book/ideen-check.js).
    ...ideenCheckState(),
    loading: false,
    busy: false,
    // Ideen mit laufendem Stufenwechsel (book/ideen.js#setIdeeStatus) — sperrt
    // nur deren Haken, nicht die ganze Karte.
    statusPendingIds: [],
    errorMessage: '',
    // Orte mit zugeklappter Erledigt-Liste (book/ideen.js#_setDoneOpen). Als
    // Accessor hier statt im Methoden-Spread, der Getter sofort auswerten würde.
    doneClosedPlaces: [],
    // Reihenfolge der Liste (book/ideen.js#IDEEN_SORTS), je Konto gemerkt.
    ideenSort: 'manual',
    get doneOpen() { return this._isDoneOpen(); },
    set doneOpen(open) { this._setDoneOpen(open); },
    // Hinweis aufs Ideen-Board (book/ideen.js#_noteBoardHintPlace): Orte mit neuen
    // Ideen in dieser Sitzung, je Buch. Bewusst nicht in resetIdeen — der
    // Seitenwechsel ist genau der Moment, in dem gezaehlt werden soll.
    _boardHintPlaces: null,
    boardHintDue: false,
    // In dieser Karte wurde angelegt: nach einem Abschnittswechsel kehrt der
    // Cursor ins Feld zurueck (book/ideen.js#_refocusAfterPlaceChange).
    // Zurueckgesetzt erst beim Schliessen der Karte, nicht beim Seitenwechsel.
    _seriesActive: false,
    // Ziehen am Griff (book/ideen-dnd.js, ideen-board/tree-drop.js).
    _ideenSortable: null,
    _treeDropEl: null,
    _treeDropLane: '',
    _treeDropOff: null,
    _treeDropSpring: null,
    _ideeWrites: null,
    _orderWrites: {},
    _lifecycle: null,

    init() {
      this._lifecycle = setupCardLifecycle(this, {
        showFlag: 'showIdeenCard',
        // showNeedsBookId=false: Ideen sind seiten-/kapitel-, nicht buch-
        // gebunden — onShow soll auch greifen, wenn kein Buch in der Combobox
        // aktiv ist (currentPage bzw. ideenChapterId reicht).
        showNeedsBookId: false,
        jobRuns: [{ type: 'ideen-auto-check', timer: '_ideenCheckPollTimer', idle: { ideenCheckRunning: false, ideenCheckPageId: null, ideenCheckResult: '' } }],
        onShow: async () => {
          // Ins Feld nur, wenn sich der Fokus während des Ladens nicht bewegt hat:
          // das Zitat-Kürzel fokussiert selbst, und wer schon mit Esc in den Text
          // zurück ist oder woanders klickt, bekäme ihn sonst entrissen.
          // Zurück/Neuladen stellt nur die Leiste wieder her, ohne den Fokus zu nehmen.
          const focusId = takeCardRequest(CARD_REQUEST.IDEE_FOCUS);
          const stay = !!takeAsideRestore('ideen') || focusId != null;
          const focusMoved = await focusMovedDuring(() => this.loadIdeen());
          this.$nextTick(() => {
            const ta = this.$el?.querySelector('.ideen-input');
            if (ta && !stay && !focusMoved && asideModule(window.__app.asideSlot)?.partial === 'ideen') ta.focus();
            this._takeIdeenQuote();
            this._showIdee(focusId);
          });
        },
        onHide: () => { this._seriesActive = false; },
        onBookChanged: () => this.resetIdeen(),
        onViewReset: () => this.resetIdeen(),
        extraListeners: [
          { type: EVT.IDEEN_STAGES_CHANGED, handler: (e) => this._onStagesChanged(e) },
          { type: EVT.CARD_REQUEST, handler: (e) => {
            if (!window.__app.showIdeenCard) return;
            if (e.detail?.key === CARD_REQUEST.IDEEN_QUOTE) this._takeIdeenQuote();
            if (e.detail?.key === CARD_REQUEST.IDEE_FOCUS) this._showIdee(takeCardRequest(CARD_REQUEST.IDEE_FOCUS));
          } },
          // Offline vorgemerkte Ideen sind auf dem Server: neu laden, damit die
          // temporären IDs den echten weichen (repo/ideen-queue.js).
          { type: EVT.IDEEN_QUEUE_CHANGED, handler: (e) => { if (e.detail?.flushed && window.__app.showIdeenCard) this.loadIdeen({ silent: true }); } },
          // Idee aus einem Chat-Vorschlag angelegt oder geändert (Abschnitts-/Buch-/Recherche-Chat).
          { type: EVT.IDEEN_CHANGED, handler: () => { if (window.__app.showIdeenCard) this.loadIdeen({ silent: true }); } },
          // Live-Abgleich: Ideen in einem anderen Tab, auf einem anderen Gerät
          // oder von einer anderen Person geändert (app-collab-stream.js,
          // docs/live-sync.md). Die Plaketten zieht der Abgleich selbst nach;
          // ohne das hier zeigte die offene Leiste einen anderen Stand als sie.
          { type: EVT.BOOK_META_CHANGED, handler: (e) => {
            if (!window.__app.showIdeenCard || !e.detail?.kinds?.includes('ideen')) return;
            if (!isSelectedBook(e.detail.bookId)) return;
            this.loadIdeen({ silent: true });
          } },
        ],
      });

      // Page-Modus: Seitenwechsel triggert Reload (wenn offen). Der Stand des
      // alten Abschnitts fällt sofort weg (`_resetPlaceState`), der Entwurf im
      // Anlegen-Feld bleibt — auch über den kurzen `currentPage = null` von
      // selectPage im Edit-Modus hinweg.
      this.$watch(() => window.__app.currentPage?.id, async (pid) => {
        if (window.__app.ideenScope !== 'page') return;
        this._resetPlaceState();
        if (!pid) return;
        if (window.__app.showIdeenCard) { await this.loadIdeen(); this._refocusAfterPlaceChange(); }
      });

      // Chapter-Modus: Kapitelwechsel triggert Reload (wenn offen).
      this.$watch(() => window.__app.ideenChapterId, async (cid) => {
        if (window.__app.ideenScope !== 'chapter') return;
        this._resetPlaceState();
        if (!cid) return;
        if (window.__app.showIdeenCard) { await this.loadIdeen(); this._refocusAfterPlaceChange(); }
      });

      // Kapitelreview-Kapitelwahl synchronisieren: wechselt User dort das
      // Kapitel (Combobox/Seitenbaum), wandert die Chapter-Ideen-Karte mit.
      this.$watch(() => window.__app.kapitelReviewChapterId, (cid) => {
        if (window.__app.ideenScope !== 'chapter') return;
        const id = parseInt(cid, 10);
        if (id) window.__app.ideenChapterId = id;
      });

      // Scope-Wechsel: State leeren + neu laden (falls Karte offen) +
      // Card-Element in passenden Slot verschieben (page → #partial-ideen
      // neben Editor, chapter → #kapitel-ideen-slot neben Kapitelreview).
      this.$watch(() => window.__app.ideenScope, async (scope) => {
        this._relocate(scope);
        this._resetPlaceState();
        if (window.__app.showIdeenCard) await this.loadIdeen();
      });
      this.$nextTick(() => this._relocate(window.__app.ideenScope));
    },

    _relocate(scope) {
      const targetId = scope === 'chapter' ? 'kapitel-ideen-slot' : 'partial-ideen';
      const target = document.getElementById(targetId);
      if (target && this.$el.parentNode !== target) target.appendChild(this.$el);
    },

    destroy() {
      this._lifecycle?.destroy();
      this._unbindIdeenDnd();
      this.closeActionMenu();
      this._releasePickerPopover();
    },

    // Markierung aus dem Text (⌘/Strg+Shift+2, editor/aside-hotkeys.js) als
    // Zitat ins Eingabefeld — gespeichert wird erst mit Enter.
    _takeIdeenQuote() {
      const quote = takeCardRequest(CARD_REQUEST.IDEEN_QUOTE);
      if (!quote?.text) return;
      if (quote.passage) this._draftPassages = [...this._draftPassages, { ...quote, text: collapseSpace(quote.text) }];
      applyQuoteToInput(this, 'newContent', this.$el?.querySelector('.ideen-input'), quote.text);
    },

    // Idee zu einer angeklickten Marke im Text (cards/idee-marks-card.js).
    _showIdee(id) {
      if (id == null) return;
      const root = this.$el;
      this.$nextTick(() => jumpToRow(() => root.querySelector(`[data-idee-id="${id}"]`), 'idee-reveal-flash', { block: 'nearest' }));
    },

    ...ideenMethods,
    ...ideenDndMethods,
    ...ideenLinkMethods,
    ...ideenCheckMethods,
    ...pickerPopoverMethods,
    ...actionMenuMethods,
  }));
}
