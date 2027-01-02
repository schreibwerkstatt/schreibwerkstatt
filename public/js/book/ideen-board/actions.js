// Laden, Filtern, Schreiben und Drag&Drop des Ideen-Boards.
// `this` = die ideenBoardCard-Instanz.

import { fetchJson } from '../../utils.js';
import { sameData } from '../../utils/same-data.js';
import { patchIdee, patchedIdeeRow, overlayPendingIdeen } from '../../repo/ideen-queue.js';
import { loadSortable } from '../../lazy-libs.js';
import {
  patchSortableOnce, revertSortable, boardSortableOpts, endBoardDrag, dragIdle, droppedInside,
} from '../../sortable-dnd.js';
import {
  IDEE_STATUSES, ideeStatus, isOpenIdee, LANE_BOOK,
  normalizeIdeeStages,
} from '../ideen-shared.js';
import {
  buildLaneOrder, laneAnchorOptions, buildBoard, chapterFilterOptions, statusTotals, boardColumns, IDEE_SORT_KEYS,
  compareIdeeManual, laneKeyResolver, ideeRevealPatch,
} from './model.js';
import { memoMethods } from '../../cards/card-memo.js';
import { columnSortMethods, cellOrderAfterDrop } from '../../cards/board-column-sort.js';
import { bookStill, isSelectedBook, loadToken, clearLoadFailed } from '../../cards/book-guard.js';
import { ideenBoardTreeDrop } from './tree-drop.js';
import { ideenBoardMove } from './move.js';
import { ideenBoardFilters } from './filters.js';
import { syncFilterUsage } from '../../filter-usage.js';
import { scrollToWhenReady } from '../../utils/scroll-when-ready.js';

// Key in einer Klapp-Liste umschalten — immer als neue Liste (siehe
// toggleLaneFold).
function toggleKey(list, key) {
  const arr = Array.isArray(list) ? list : [];
  return arr.includes(key) ? arr.filter(k => k !== key) : [...arr, key];
}

export const ideenBoardActions = {
  // ── Ansicht ──────────────────────────────────────────────────────────────
  // Spalten = aktive Stufen + abgeschaltete, in denen noch Ideen stehen
  // (model.js#boardColumns). Stufen-Knoepfe und Drop-Ziele bieten dagegen nur
  // die AKTIVEN an (`isStageActive`).
  statuses() {
    return this._memo('columns', [this.stages, this.ideen], () => boardColumns(this.stages, this.ideen));
  },
  isStageActive(s) { return (this.stages || IDEE_STATUSES).includes(s); },
  inactiveStageTip(s) { return window.__app.t('ideenBoard.stageInactive', { status: this.statusLabel(s) }); },

  // Ein Pass ueber den Bestand fuer alle Bahnen und Spalten (Memo-Pattern:
  // das Template fragt das Board mehrfach pro Render — Bahnen, Karten, Zaehler).
  board() {
    return this._memo('board',
      [...this._filterDeps(),
        this.collapsedLanes, this.collapsedChapters, this.columnSort, this.pinnedLaneKeys],
      () => buildBoard({
        ideen: this.ideen,
        ...this._filterArgs(),
        collapsedLanes: this.collapsedLanes,
        collapsedChapters: this.collapsedChapters,
        columnSort: this.columnSort,
        pinnedLanes: this.pinnedLaneKeys,
      }));
  },
  lanes() { return this.board().lanes; },
  hiddenCount() { return this.board().hiddenByFilter; },
  visibleCount() { return this.board().visible; },
  totalCount() { return this.board().total; },
  statusTotal(s) {
    return this._memo('statusTotals', [this.ideen], () => statusTotals(this.ideen))[s] || 0;
  },
  // Trefferzaehler der Filterleiste. Nennt das Ausgeblendete ausdruecklich —
  // ein blosses „12" liesse offen, ob die uebrigen erledigt, gefiltert oder weg
  // sind.
  countLabel() {
    const app = window.__app;
    const hidden = this.hiddenCount();
    return hidden > 0
      ? app.t('ideenBoard.countFiltered', { n: this.visibleCount(), total: this.totalCount(), hidden })
      : app.t('ideenBoard.countAll', { n: this.totalCount() });
  },
  // ── Sortierung pro Spalte ────────────────────────────────────────────────
  // Jede Stufe sortiert fuer sich (`columnSort`, Filter-Scope `ideenBoard`);
  // ohne Eintrag steht die Spalte in ihrer urspruenglichen, per Drag gesetzten
  // Position (`sort_order`). Nur dort zieht man innerhalb der Spalte.
  ...columnSortMethods(IDEE_SORT_KEYS),
  chapterOptions() {
    return this._memo('chapterOptions', [this.ideen, this.laneOrder],
      () => chapterFilterOptions(this.ideen, this.laneOrder));
  },
  // Bahn-Key einer Idee bzw. eines Anker-Keys — loest den Kapitel-Anker eines
  // Einabschnitts-Kapitels auf dessen Bahn auf (model.js#buildLaneOrder).
  _laneKeyOf(ideeOrKey) {
    return this._memo('laneKeyOf', [this.laneOrder], () => laneKeyResolver(this.laneOrder))(ideeOrKey);
  },
  laneLabel(lane) {
    if (lane.kind === 'unknown') return window.__app.t('ideenBoard.laneUnknown');
    if (lane.kind === 'book') return window.__app.t('ideenBoard.laneBook');
    return lane.label || window.__app.t(lane.kind === 'chapter' ? 'ideenBoard.laneChapterFallback' : 'ideenBoard.lanePageFallback');
  },
  // ── Klappen ──────────────────────────────────────────────────────────────
  // Zwei unabhaengige Achsen, beide als Liste von Bahn-Keys im Filter-Scope
  // `ideenBoard` (per Buch im localStorage, siehe cards/ideen-board-card.js):
  //   collapsedLanes    — die KARTEN dieser Bahn sind eingeklappt.
  //   collapsedChapters — die SEITEN-BAHNEN dieses Kapitels sind in die
  //                       Kapitelzeile gefaltet.
  // Sie sind getrennt, weil sie Verschiedenes beantworten: „zeig mir die
  // Gliederung des Kapitels ohne seine Seiten" und „zeig mir die Bahn, aber
  // nicht ihre Notizen".
  //
  // Immer eine NEUE Liste schreiben, nie die bestehende mutieren: der
  // Board-Memo vergleicht seine Deps per Identitaet, und die Default-Liste des
  // Filter-Scopes ist ein geteiltes Objekt (filter-persist.js legt sie beim
  // Restore direkt auf die Karte).
  toggleLaneFold(lane) {
    if (!lane?.key) return;
    this.collapsedLanes = toggleKey(this.collapsedLanes, lane.key);
  },
  toggleChapterFold(lane) {
    if (lane?.kind !== 'chapter') return;
    this.collapsedChapters = toggleKey(this.collapsedChapters, lane.key);
  },
  // Beschriftung des Kapitel-Griffs: wie viele BELEGTE Seiten-Bahnen darunter
  // haengen (leere erscheinen ohnehin nicht, und eine Zahl, die sie mitzaehlte,
  // liesse beim Aufklappen weniger Zeilen erscheinen als angekuendigt).
  foldChapterTip(row) {
    const app = window.__app;
    return row.childCollapsed
      ? app.t('ideenBoard.chapterExpand', {
        lanes: app.tn('ideenBoard.laneCount', row.childLanes), ideen: app.tn('ideenBoard.ideeCount', row.foldedCount),
      })
      : app.t('ideenBoard.chapterCollapse', { n: row.childLanes });
  },
  foldLaneTip(row) {
    const app = window.__app;
    return app.t(row.collapsed ? 'ideenBoard.laneExpand' : 'ideenBoard.laneCollapse', { n: row.count });
  },

  // Sprung an die Stelle im Buch, an der die Pendenz haengt. Der Hash-Router ist
  // SSoT der Navigation — hier wird nur das Ziel gebaut.
  openLane(lane) {
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId || !lane || lane.kind === 'unknown' || lane.kind === 'book') return;
    location.hash = lane.kind === 'chapter'
      ? `#book/${bookId}/kapitel/${lane.id}`
      : `#book/${bookId}/page/${lane.id}`;
  },

  // Drop einer Buch-Idee aufs Inhaltsverzeichnis (tree-drop.js).
  ...ideenBoardTreeDrop,
  ...ideenBoardMove,
  ...ideenBoardFilters,

  // Memo-Helper (cards/card-memo.js); `this._memos` wird in loadBoard/resetBoard geleert.
  ...memoMethods,

  // ── Laden ────────────────────────────────────────────────────────────────
  /** `silent`: Tab-Rueckkehr — Board bleibt stehen (kein `loading`), gleiche
   *  Daten werden verworfen, ein Fehler laesst den alten Stand stehen. Ist eine
   *  Karte gegriffen, wartet es und holt danach frisch. */
  async loadBoard({ silent = false } = {}) {
    const app = window.__app;
    const bookId = Alpine.store('nav').selectedBookId;
    if (!bookId) { this.resetBoard(); return; }
    const isCurrent = loadToken(this, '_boardLoadSeq', bookId);
    let changed = false;
    if (!silent) {
      this.loading = true;
      this._memos = {};
    }
    const before = this.ideen;
    try {
      const data = await fetchJson(`/ideen/board?book_id=${bookId}`);
      // Offline vorgemerkte Writes darüberlegen (repo/ideen-queue.js).
      const ideen = await overlayPendingIdeen(Array.isArray(data?.ideen) ? data.ideen : [], (r) => String(r.book_id) === String(bookId));
      if (!isCurrent()) return;
      clearLoadFailed(this);
      // Bestand unterwegs geändert (jeder Schreibweg ersetzt `ideen`): die Antwort
      // kennt das evtl. nicht — frisch holen statt es zurückzudrehen.
      if (silent && this.ideen !== before) return this.loadBoard({ silent: true });
      const idle = silent && dragIdle();
      if (idle) { await idle; return isCurrent() ? this.loadBoard({ silent: true }) : undefined; }
      this._boardBookId = bookId;
      const rewrittenIds = Array.isArray(data?.rewritten_ids) ? data.rewritten_ids : [];
      if (silent && sameData(ideen, this.ideen) && sameData(normalizeIdeeStages(data?.stages), this.stages)
          && sameData(rewrittenIds, this.rewrittenIds)) {
        // Hat dieses stille Laden ein lautes überholt (Tab-Rückkehr mitten im
        // Öffnen), räumt das überholte seine Ladeanzeige nicht mehr ab — dann
        // muss es hier geschehen, sonst bliebe das Raster ausgeblendet.
        if (this.loading) { this.loading = false; this._memos = {}; await this._ensureBoardSortables(); }
        return;
      }
      changed = true;
      // Neuer Stand vom Server (fremde Änderung, Offline-Abgleich, Buchwechsel):
      // die Records zeigten auf einen Bestand, den es so nicht mehr gibt.
      this._clearHistory();
      this.ideen = ideen;
      this.stages = normalizeIdeeStages(data?.stages);
      this.rewrittenIds = rewrittenIds;
      this.laneOrder = buildLaneOrder(Alpine.store('nav').tree);
      this.errorMessage = '';
      this._publishCounts();
      this._memos = {};
      this._pruneSelection();
    } catch {
      // `loading` bei stillem Laden: es hat ein lautes überholt und muss für es melden.
      if (!isCurrent()) return;
      if (silent && !this.loading) return false;
      this.errorMessage = app.t('ideenBoard.error.load');
      this.ideen = [];
      this._boardBookId = null;
      return false;
    } finally {
      if (isCurrent.latest() && (!silent || changed || this.loading)) {
        this.loading = false;
        this._memos = {};
        await this._ensureBoardSortables();
      }
    }
  },

  resetBoard() {
    this.resetChatProposals();
    this.ideen = [];
    this._boardBookId = null;
    this.rewrittenIds = [];
    this.onlyStale = false;
    this.onlyOverdue = false;
    this.stages = [...IDEE_STATUSES];
    this.laneOrder = [];
    this.newContent = '';
    this.newLaneKey = LANE_BOOK;
    this.pinnedLaneKeys = [];
    this.assigningId = null;
    this.assignLaneKey = '';
    this.editingId = null;
    this.editingDraft = '';
    this.linkPickerIdeeId = null;
    this.linkPickerKind = 'research';
    this.linkPickerTargetId = '';
    this._releasePickerPopover();
    this.selectedIds = [];
    this._clearHistory();
    this._historyGroup = null;
    this.closeActionMenu();
    // Filterfelder bleiben unangetastet: sie gehoeren dem Filter-Scope
    // (filter-persist.js) und werden im Lifecycle VOR dem Nachladen restauriert.
    // Wuerde der Reset sie mitnehmen, holte der Buchwechsel das ungefilterte
    // Board und der restaurierte Filter zeigte auf nichts.
    this.errorMessage = '';
    this.busy = false;
    this._memos = {};
    this._destroyBoardSortables();
  },

  // Die Seitenbaum-Plaketten haengen an denselben Zahlen wie das Board. Wer hier
  // eine Pendenz abhakt, soll die Plakette der Seite nicht erst nach einem
  // Neuladen fallen sehen — die Maps werden darum aus dem Bestand neu gebildet
  // (nicht inkrementell gepatcht: das Board kennt ohnehin alle Ideen des Buchs).
  // Nur, solange der Bestand der des gewählten Buchs ist (`_boardBookId`): ein
  // Schreiben, das nach dem Buchwechsel zurückkommt, trifft ein geleertes Board
  // und schriebe leere Zähler über das neue Buch.
  _publishCounts() {
    const badges = Alpine.store('badges');
    if (!badges || !isSelectedBook(this._boardBookId)) return;
    const pages = {};
    const chapters = {};
    for (const idee of (this.ideen || [])) {
      if (!isOpenIdee(idee)) continue;
      if (idee.page_id != null) pages[idee.page_id] = (pages[idee.page_id] || 0) + 1;
      else if (idee.chapter_id != null) chapters[idee.chapter_id] = (chapters[idee.chapter_id] || 0) + 1;
    }
    badges.ideenCounts = pages;
    badges.chapterIdeenCounts = chapters;
  },

  // ── Schreiben ────────────────────────────────────────────────────────────
  async setIdeeStatus(idee, status) {
    if (!idee || !this.isStageActive(status)) return;
    if (ideeStatus(idee) === status) return;
    const before = this._findIdee(idee.id) || idee;
    const cellBefore = this._cellIdsOf(before);
    const row = await this._patchIdee(idee, { status });
    this._recordIdeeFields(before, row, ['status'], { cellBefore });
    return row;
  },

  // IDs der Zelle (Bahn × Stufe) einer Idee in ihrer manuellen Reihenfolge,
  // ueber den GANZEN Bestand — auch was der Textfilter ausblendet.
  _cellIdsOf(idee) {
    if (!idee) return [];
    const lane = this._laneKeyOf(idee);
    const status = ideeStatus(idee);
    return (this.ideen || [])
      .filter(i => this._laneKeyOf(i) === lane && ideeStatus(i) === status)
      .sort(compareIdeeManual)
      .map(i => i.id);
  },

  // Optimistisch: die Idee steht sofort am Ziel, bei Fehler wieder am alten
  // Stand. Pflicht fuer den Drop (sortable-dnd.js#revertSortable): sonst
  // springt die Karte bis zur Antwort in ihre Quellzelle zurueck.
  // Nach einem Buchwechsel `null`: kein Aufrufer zeichnet dann einen Schritt auf.
  async _patchIdee(idee, body) {
    const still = bookStill();
    const app = window.__app;
    const prev = (this.ideen || []).find(i => i.id === idee.id) || idee;
    this._replaceIdee(patchedIdeeRow(prev, body));
    this.busy = true;
    try {
      const row = await patchIdee(prev, body);
      if (!still()) return null;
      this._replaceIdee(row);
      this.errorMessage = '';
      this._publishCounts();
      return row;
    } catch {
      if (!still()) return null;
      this._replaceIdee(prev);
      this.errorMessage = app.t('ideenBoard.error.save');
      return null;
    } finally {
      this._releaseBusy();
    }
  },

  // `busy` für eine ganze Folge von Schreibschritten (Sammelaktion, Undo einer
  // Gruppe) halten: die Einzelschritte geben es sonst zwischendurch frei, und
  // ein Drag oder Klick liefe mitten in die Folge.
  async _holdBusy(fn) {
    this._busyHold = (this._busyHold || 0) + 1;
    this.busy = true;
    try { return await fn(); } finally {
      this._busyHold = Math.max(0, this._busyHold - 1);
      this._releaseBusy();
    }
  },
  _releaseBusy() { this.busy = (this._busyHold || 0) > 0; },

  _replaceIdee(row) {
    if (!row) return;
    this.ideen = this.ideen.map(i => (i.id === row.id ? row : i));
    this._memos = {};
  },

  // Was die Ansicht ändern müsste, damit die Idee sichtbar ist (leer = ist sie).
  _ideeRevealPatch(idee) {
    return ideeRevealPatch(idee, {
      ...this._filterArgs(),
      collapsedLanes: this.collapsedLanes, collapsedChapters: this.collapsedChapters,
    });
  },
  ideeHiddenInView(idee) { return Object.keys(this._ideeRevealPatch(idee)).length > 0; },

  // Eine Idee ins Bild holen (z.B. «Im Board zeigen» im Ideen-Chat):
  // Filter, die sie ausblenden, und Klappungen ihrer Bahn zurücknehmen
  // (model.js#ideeRevealPatch), dann zur Karte bzw. Listenzeile scrollen und
  // sie kurz aufleuchten lassen.
  async revealIdee(id) {
    const idee = (this.ideen || []).find(i => i.id === id);
    if (!idee) return;
    const patch = this._ideeRevealPatch(idee);
    if (Object.keys(patch).length) { Object.assign(this, patch); this._memos = {}; syncFilterUsage('ideenBoard'); }
    await this.$nextTick();
    await this._ensureBoardSortables();
    scrollToWhenReady(() => this._ideeEl(id), { block: 'nearest' });
    this.flashIdee(id);
  },

  _ideeEl(id) {
    return this.$root?.querySelector(`[data-idee-card-id="${id}"], [data-idee-row-id="${id}"]`) || null;
  },

  // Nur kurz aufleuchten lassen, ohne zu scrollen (Ideen-Chat-Übernahme).
  async flashIdee(id) {
    await this.$nextTick();
    const el = this._ideeEl(id);
    if (!el) return;
    el.classList.remove('idee-reveal-flash');
    void el.offsetWidth;
    el.classList.add('idee-reveal-flash');
    setTimeout(() => el.classList.remove('idee-reveal-flash'), 1600);
  },

  // Nur echte Anker (Kapitel, Seiten) — die Ziele beim Zuordnen einer Buch-Idee.
  anchorLaneOptions() {
    return this._memo('anchorLaneOptions', [this.laneOrder],
      () => laneAnchorOptions(this.laneOrder, window.__app.t.bind(window.__app)));
  },

  // Löschen: ideen-methods-shared.js#deleteIdee (geteilt mit der Ideen-Karte).
  // Der Snapshot geht in die Historie: Undo legt die Idee neu an.
  _afterIdeenRemoved(rows) {
    this._memos = {};
    this._publishCounts();
    const snaps = (rows || []).map(r => ({ id: r.id, row: { ...r, links: [...(r.links || [])] } }));
    if (snaps.length) this._recordIdee({ kind: 'delete-ideen', snaps });
  },
  _ideenErrorKey(kind) { return `ideenBoard.error.${kind}`; },

  // ── Drag & Drop ──────────────────────────────────────────────────────────
  // Angebunden werden die Status-Zellen JEDER Bahn. Anders als im Recherche-
  // Board sind sie nicht stabil (Bahnen kommen und gehen mit dem Filter), darum
  // wird nach jedem Board-Wechsel neu angebunden.
  //
  // Ein Zug in eine andere Spalte setzt den Status, ein Zug in eine andere
  // Bahn den Anker (beides in einem PATCH). Quer zur Bahn zieht nur eine
  // offene Idee (`_canDropMove`); dazu der Drop aufs Inhaltsverzeichnis
  // (`_trackTreeDrop`) fuer Anker, die im Board noch keine Bahn haben.
  async _ensureBoardSortables() {
    if (!window.__app?.showIdeenBoardCard) { this._destroyBoardSortables(); return; }
    try { await loadSortable(); } catch { return; }
    await this.$nextTick();
    this._initBoardSortables();
  },

  _destroyBoardSortables() {
    for (const s of (this._boardSortables || [])) { try { s.destroy(); } catch { /* schon weg */ } }
    this._boardSortables = [];
    endBoardDrag();
    this._stopTreeDrop();
  },

  _initBoardSortables() {
    const Sortable = window.Sortable;
    if (!Sortable) return;
    patchSortableOnce(Sortable);
    this._destroyBoardSortables();
    const cells = this.$root?.querySelectorAll('[data-idee-status-cell]') || [];
    for (const el of cells) {
      const laneKey = el.dataset.ideeLane || '';
      // Karten-Board-Optionen + Drag-Zustand: sortable-dnd.js#boardSortableOpts.
      this._boardSortables.push(new Sortable(el, boardSortableOpts(Sortable, {
        // Eine leere Zelle faengt nur, wenn der Zeiger IN ihr steht: seit
        // offene Ideen quer zur Bahn ziehen, griffe ein Saum die leere Zelle
        // der Bahn darueber, sobald man am oberen Zellrand umsortiert.
        emptyInsertThreshold: 0,
        // Neben einer Zelle losgelassen gilt der Platzhalter (onBoardSortEnd).
        revertOnSpill: false,
        draggable: '.idee-board-card',
        handle: '.idee-board-grip',
        sort: this.isColumnManual(el.dataset.ideeStatusCell || ''),
        // Gruppenname pro Bahn; quer dazu entscheidet `put` je Drag. Eine
        // abgeschaltete Stufe nimmt nichts auf — gelesen wird beim Drag, weil
        // das Umschalten die Zellen nicht neu anbindet.
        group: {
          name: `idee-lane-${laneKey}`,
          pull: true,
          put: (to, from, dragEl) => {
            const toStatus = to?.el?.dataset?.ideeStatusCell || '';
            if (!this.isStageActive(toStatus)) return false;
            const fromLane = from?.el?.dataset?.ideeLane || '';
            return fromLane === laneKey || this._canDropMove(fromLane, laneKey, toStatus, dragEl);
          },
        },
        onStart: (evt) => {
          const dragged = (this.ideen || []).find(i => i.id === parseInt(evt.item?.dataset?.ideeCardId, 10));
          if (this.canMove(dragged)) this._trackTreeDrop();
        },
        onEnd: (evt) => this.onBoardSortEnd(evt, this._endTreeDrop()),
      })));
    }
  },

  // Innerhalb einer Spalte zieht man nur, solange sie in ihrer urspruenglichen
  // Position steht — sonst ordnete ihre Sortierung die Karte gleich wieder um.
  // Umgeschaltet wird an den bestehenden Instanzen, je Zelle nach IHRER Spalte
  // (Watcher in ideen-board-card.js).
  _applyManualSortOption() {
    for (const s of (this._boardSortables || [])) {
      try { s.option('sort', this.isColumnManual(s.el?.dataset?.ideeStatusCell || '')); } catch { /* schon weg */ }
    }
  },

  // Immer zuerst reverten: Alpine x-for ist alleiniger DOM-Besitzer. Vorher wird
  // aus dem DOM nur abgelesen, wohin die Karte fiel. Ein Zug in eine andere
  // Spalte setzt den Status; steht die ZIELSPALTE in ihrer urspruenglichen
  // Position, wird danach die Zielzelle neu durchnummeriert (scheitert der Status, bleibt die Reihenfolge
  // unangetastet). Ein Zug einer offenen Idee in eine andere Bahn — oder auf
  // einen Eintrag im Inhaltsverzeichnis (`treeLane`) — haengt sie dort an.
  async onBoardSortEnd(evt, treeLane = '') {
    const ideeId = parseInt(evt.item?.dataset?.ideeCardId, 10);
    const target = evt.to?.dataset?.ideeStatusCell || '';
    const domIds = [...(evt.to?.querySelectorAll('[data-idee-card-id]') || [])]
      .map(el => parseInt(el.dataset.ideeCardId, 10));
    const sameCell = evt.from === evt.to;
    const fromLane = evt.from?.dataset?.ideeLane || '';
    const toLane = evt.to?.dataset?.ideeLane || '';
    const manual = this.isColumnManual(target);
    const inside = droppedInside(evt, evt.from?.closest('.ideen-board-wrap'));
    revertSortable(evt);
    if (!Number.isFinite(ideeId) || (!treeLane && !inside)) return;
    // Gezogen wird in Serie: ein Zug wartet, bis der vorige gespeichert ist.
    const still = bookStill();
    const drop = (this._boardDrops || Promise.resolve()).then(async () => {
      const idee = still() && !this.busy && (this.ideen || []).find(i => i.id === ideeId);
      if (!idee) return;
      // Ein Drop = ein Undo-Schritt (Stufe/Ort + Reihenfolge der Zielzelle).
      this._beginHistoryGroup();
      try {
        await this._dropIdee(idee, { ideeId, target, domIds, sameCell, fromLane, toLane, manual, treeLane, evt });
      } finally {
        this._endHistoryGroup();
      }
    });
    this._boardDrops = drop.catch(() => {});
    return drop;
  },

  async _dropIdee(idee, { ideeId, target, domIds, sameCell, fromLane, toLane, manual, treeLane, evt }) {
    if (treeLane) { await this._reanchorIdee(idee, treeLane); return; }
    if (fromLane !== toLane) {
      if (!this._canDropMove(fromLane, toLane, target, evt.item)) return;
      const row = await this._reanchorIdee(idee, toLane, target);
      if (row && manual) await this._saveCellOrder(ideeId, domIds);
      return;
    }
    if (sameCell && (!manual || evt.oldIndex === evt.newIndex)) return;
    if (!sameCell) {
      await this.setIdeeStatus(idee, target);
      const moved = (this.ideen || []).find(i => i.id === ideeId);
      if (!moved || ideeStatus(moved) !== target) return;
    }
    if (manual) await this._saveCellOrder(ideeId, domIds);
  },

  // Zelle = gleiche Bahn (Anker) + gleiche Stufe, ueber den GANZEN Bestand —
  // auch was der Textfilter gerade ausblendet (cellOrderAfterDrop).
  async _saveCellOrder(ideeId, domIds) {
    const still = bookStill();
    const idee = (this.ideen || []).find(i => i.id === ideeId);
    if (!idee) return;
    const cellIds = this._cellIdsOf(idee);
    const ids = cellOrderAfterDrop(cellIds, domIds, ideeId);
    const prev = new Map(this.ideen.map(i => [i.id, i.sort_order || 0]));
    const rank = new Map(ids.map((id, i) => [id, i + 1]));
    // Optimistisch: sofort umsortiert anzeigen, bei Fehler zurueck.
    const apply = (orderOf) => {
      this.ideen = this.ideen.map(i => (rank.has(i.id) ? { ...i, sort_order: orderOf(i.id) } : i));
      this._memos = {};
    };
    apply(id => rank.get(id));
    this.busy = true;
    try {
      await fetchJson('/ideen/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: Alpine.store('nav').selectedBookId, ids }),
      });
      if (!still()) return;
      // Erneut setzen: ein Laden, das während des Speicherns ankam, hatte noch die
      // alte Reihenfolge; eines, das noch unterwegs ist, holt dadurch neu.
      apply(id => rank.get(id));
      this.errorMessage = '';
      this._recordIdee({ kind: 'idee-order', before: cellIds.filter(id => ids.includes(id)), after: ids });
    } catch {
      if (!still()) return;
      apply(id => prev.get(id));
      this.errorMessage = window.__app.t('ideenBoard.error.save');
    } finally {
      this._releaseBusy();
    }
  },
};
