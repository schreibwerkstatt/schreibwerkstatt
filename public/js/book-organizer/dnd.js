// DnD- + Struktur-Slice: Sortable-Setup, Page-/Chapter-Drop-Handler und die
// tastatur-/button-getriebenen Struktur-Moves (promote/demote, Combobox-Move).
//
// Geteilter SortableJS-Kern (Patch, Revert, Tuning, x-ignore) liegt in
// [public/js/sortable-dnd.js] — beim Sortable-Bump dort verifizieren.

import {
  patchSortableOnce,
  revertSortable,
  markDragIgnore,
  unmarkDragIgnore,
  BASE_SORTABLE_OPTS,
} from '../sortable-dnd.js';
import { MAX_CHAPTER_DEPTH } from './constants.js';

export const dndMethods = {
  // Karten-Wurzel fuer DOM-Abfragen. NICHT `this.$root`: Alpine loest `$root`
  // zur naechsten x-data-Wurzel des AUFRUFENDEN Elements auf. Kommt der Aufruf
  // aus einer Unterkomponente (Zeilen-Combobox → movePageToBook, klappbare
  // Laengenverteilung → jumpToChapter), saehe `_initSortables` nur deren DOM,
  // faende keine Listen, und die Karte stuende ohne DnD da. `_cardEl` setzt
  // die Karte in init().
  _cardRoot() {
    return this._cardEl || this.$root;
  },

  _destroySortables() {
    for (const s of this._sortables) { try { s.destroy(); } catch {} }
    this._sortables = [];
  },

  // Sortable-Instanzen frisch an das aktuelle DOM binden. Alpine-x-for
  // rekonziliert nach Workstate-Mutationen und kann Container-Elemente
  // austauschen — Sortable-Refs zeigen sonst auf stale Nodes und folgende Drops
  // verschieben Items in unsichtbaren alten Listen. Einziger zugelassener Weg
  // zum Re-Init: enthaelt zwingend `_refreshSortableDisabled` (Such-Invariante).
  async _reattachSortables() {
    this._destroySortables();
    await this.$nextTick();
    this._initSortables();
    this._refreshSortableDisabled();
  },

  _initSortables() {
    const Sortable = window.Sortable;
    if (!Sortable) return;
    patchSortableOnce(Sortable);
    this._destroySortables();
    // Geteiltes Präzisions-Tuning aus BASE_SORTABLE_OPTS (forceFallback-Ghost,
    // swapThreshold 0.65 gegen Nachbar-Flackern, invertSwap für stabile Backward-
    // Drops in nested Listen, revertOnSpill gegen Item-Loss). Board-spezifisch:
    // - emptyInsertThreshold 8: restriktiverer Trefferradius als das Plot-Board.
    // - scroll: am Rand des scrollenden Vorfahren (bzw. Fensters) mitscrollen —
    //   sonst endet ein Zug in langen Buechern am sichtbaren Ausschnitt.
    // - chosenClass/ghostClass/dragClass: eigene CSS-Klassen für klares
    //   visuelles Feedback (Pickup-Highlight, Ghost-Slot, Hover-Karte).
    // - onChoose/onUnchoose + onStart/onEnd: `_dragPressed` (Griff gedrueckt) und
    //   `_dragActive` (Zug laeuft) halten Neuaufbauten von aussen zurueck
    //   (persist.js#_requestRerender), bis losgelassen ist. Der Griff zaehlt mit,
    //   weil der Zug erst nach 5 px beginnt (`fallbackTolerance`) und ein
    //   Neuaufbau davor die gegriffene Liste zerstoert.
    const baseOpts = {
      ...BASE_SORTABLE_OPTS,
      emptyInsertThreshold: 8,
      scroll: true,
      scrollSensitivity: 60,
      scrollSpeed: 14,
      bubbleScroll: true,
      chosenClass: 'organizer-chosen',
      ghostClass: 'organizer-ghost',
      dragClass: 'organizer-drag-active',
      onChoose: (evt) => { this._dragPressed = true; markDragIgnore(evt); },
      onUnchoose: (evt) => this._onSortableUnchoose(evt),
      onStart: () => { this._dragActive = true; },
    };
    // Eine Chapter-Liste pro Tiefe — alle teilen die `chapters`-Gruppe, damit
    // Kapitel zwischen Levels per DnD wandern koennen. Drop-Ziel-Validierung
    // (max-depth, kein-eigener-Subtree) im onMove-Hook.
    const chapterLists = this._cardRoot().querySelectorAll('[data-organizer="chapter-list"]');
    for (const el of chapterLists) {
      this._sortables.push(new Sortable(el, {
        ...baseOpts,
        handle: '.organizer-drag-handle--chapter',
        draggable: '.organizer-chapter',
        group: { name: 'chapters', pull: true, put: ['chapters'] },
        onMove: (evt) => this._validateChapterMove(evt),
        onEnd: (evt) => this._onSortableEnd(evt, () => this._onChapterDrop(evt)),
      }));
    }
    const pageLists = this._cardRoot().querySelectorAll('[data-organizer="page-list"]');
    for (const el of pageLists) {
      this._sortables.push(new Sortable(el, {
        ...baseOpts,
        handle: '.organizer-drag-handle',
        draggable: '.organizer-page',
        group: { name: 'pages', pull: true, put: ['pages'] },
        onEnd: (evt) => this._onSortableEnd(evt, () => this._onPageDrop(evt)),
      }));
    }
  },

  // SortableJS meldet `unchoose` vor `end`: nach einem Zug steht `_dragActive` noch,
  // und erst `_onSortableEnd` holt den vorgemerkten Neuaufbau nach. Ohne Zug
  // (nur gedrueckt und losgelassen) kommt kein `end`, dann geschieht es hier.
  _onSortableUnchoose(evt) {
    unmarkDragIgnore(evt);
    this._dragPressed = false;
    this._flushRerender?.();
  },

  // Gemeinsames onEnd beider Gruppen. Ohne `originalEvent` kam das Ende nicht
  // vom Loslassen, sondern aus `Sortable.destroy()` → `_onDrop()` (Neuaufbau,
  // Buchwechsel mitten im Zug): dann nur den DOM-Move zuruecknehmen, nichts
  // speichern — der Zug war nicht fertig, und `evt` gehoert ggf. der falschen
  // Gruppe (das erste zerstoerte Sortable bekommt das Ende). Danach einen
  // waehrend des Zugs vorgemerkten Neuaufbau nachholen; laeuft gerade eine
  // Speicherung, holt ihn `_runMutation` an deren Ende nach.
  _onSortableEnd(evt, drop) {
    unmarkDragIgnore(evt);
    this._dragActive = false;
    if (!evt?.originalEvent) {
      revertSortable(evt);
    } else {
      drop();
    }
    this._flushRerender?.();
  },

  // Sortable.onMove: blockt Drops, die max-depth verletzen oder ein Kapitel in
  // seinen eigenen Subtree (oder sich selbst) ziehen wuerden. Return false →
  // Drop wird nicht akzeptiert.
  _validateChapterMove(evt) {
    const movedId = parseInt(evt.dragged?.dataset?.chapterId, 10);
    if (!Number.isFinite(movedId)) return true;
    const toEl = evt.to;
    const targetDepth = parseInt(toEl?.dataset?.organizerDepth, 10) || 1;
    const targetParentId = parseInt(toEl?.dataset?.parentChapterId, 10) || null;
    // Kein Drop in sich selbst.
    if (targetParentId === movedId) return false;
    const found = this._findChapter(movedId);
    if (!found) return true;
    // Kein Drop in eigenen Subtree.
    const descIds = this._descendantIdsOf(found.node);
    if (targetParentId != null && descIds.has(targetParentId)) return false;
    // Max-Depth-Check: targetDepth + (subtreeDepth - 1) darf MAX nicht sprengen.
    return targetDepth + this._subtreeDepth(found.node) - 1 <= MAX_CHAPTER_DEPTH;
  },

  _parseChapterIdAttr(el) {
    const raw = el?.dataset?.chapterId;
    if (raw == null || raw === '' || raw === 'null' || raw === '0') return 0;
    return parseInt(raw, 10) || 0;
  },

  // Tiefe (und optional parent_id) eines Subtrees neu setzen. `parentId`
  // weglassen laesst die Parent-Referenz des Wurzelknotens unberuehrt.
  _setSubtreeDepth(node, depth, parentId) {
    node.depth = depth;
    if (parentId !== undefined) node.parent_id = parentId;
    for (const sub of (node.subchapters || [])) {
      this._setSubtreeDepth(sub, depth + 1, node.id);
    }
  },

  // Modell-Indizes aus `old/newDraggableIndex` (zaehlt nur `draggable`-Treffer):
  // `old/newIndex` zaehlt jedes Geschwister ausser <template>, auch die
  // ausgeblendete Leer-Zeile `.organizer-empty` am Listenende — ein Drop dahinter
  // galt sonst als Positionswechsel und schickte einen wirkungslosen Order-PUT.
  // `revertSortable` arbeitet dagegen im DOM-Raum und braucht `oldIndex`.
  //
  // Beide Drop-Handler nehmen Sortables DOM-Move ZUERST zurueck — auch wenn sie
  // danach abbrechen. Ein `return` davor liesse den Knoten in der fremden Liste
  // stehen, waehrend das Modell unveraendert ist (Drift zwischen x-for und DOM).
  async _onChapterDrop(evt) {
    revertSortable(evt);
    if (this.organizerSaving) return;
    const sameBucket = evt.from === evt.to;
    if (sameBucket && evt.oldDraggableIndex === evt.newDraggableIndex) return;
    const movedId = parseInt(evt.item?.dataset?.chapterId, 10);
    if (!Number.isFinite(movedId)) return;
    const before = this._snapshotWorkstate();

    const toParentId = parseInt(evt.to?.dataset?.parentChapterId, 10) || null;
    const targetDepth = parseInt(evt.to?.dataset?.organizerDepth, 10) || 1;
    const newIndex = Number.isFinite(evt.newDraggableIndex) ? evt.newDraggableIndex : 0;

    const found = this._findChapter(movedId);
    if (!found) return;
    const node = found.node;
    found.parentList.splice(found.index, 1);

    let targetList;
    if (toParentId == null) {
      targetList = this.workTree;
    } else {
      const parent = this._findChapter(toParentId)?.node;
      if (!parent) { found.parentList.splice(found.index, 0, node); return; } // Rollback
      if (!parent.subchapters) parent.subchapters = [];
      targetList = parent.subchapters;
    }
    this._setSubtreeDepth(node, targetDepth, toParentId);
    targetList.splice(Math.max(0, Math.min(newIndex, targetList.length)), 0, node);

    const ok = await this._persistOrder({ mirror: 'chapters' });
    if (ok) this._recordReorder(before);
    // Kapitel kann den Container gewechselt haben (x-if-gated Subchapter-Divs
    // erscheinen/verschwinden) → Sortable neu binden.
    if (!sameBucket) await this._reattachSortables();
  },

  async _onPageDrop(evt) {
    revertSortable(evt);
    if (this.organizerSaving) return;
    if (evt.from === evt.to && evt.oldDraggableIndex === evt.newDraggableIndex) return;
    const pageId = parseInt(evt.item?.dataset?.pageId, 10);
    if (!Number.isFinite(pageId)) return;
    const before = this._snapshotWorkstate();
    const fromChapId = this._parseChapterIdAttr(evt.from);
    const toChapId = this._parseChapterIdAttr(evt.to);

    const pageObj = this._removePageFromBucket(fromChapId, pageId);
    if (!pageObj) return;
    pageObj.chapter_id = toChapId;
    const bucket = this._pagesBucket(toChapId);
    if (!bucket) { this._pagesBucket(fromChapId)?.push(pageObj); return; } // Rollback
    // Ziel-Index aus Sortable-Event (Position unter .organizer-page), nicht aus
    // dem DOM lesen — DOM wurde gerade revertet und ist nicht mehr massgeblich.
    const targetIdx = Number.isFinite(evt.newDraggableIndex) ? evt.newDraggableIndex : bucket.length;
    bucket.splice(Math.max(0, Math.min(targetIdx, bucket.length)), 0, pageObj);
    const ok = await this._persistOrder({
      mirror: 'pages',
      affectedChapters: [toChapId, fromChapId],
    });
    if (ok) this._recordReorder(before);
  },

  _pagesBucket(chapId) {
    if (chapId === 0) return this.soloPages;
    return this._findChapter(chapId)?.node?.pages || null;
  },

  _removePageFromBucket(chapId, pageId) {
    const bucket = this._pagesBucket(chapId);
    if (!bucket) return null;
    const idx = bucket.findIndex(p => p.id === pageId);
    return idx >= 0 ? bucket.splice(idx, 1)[0] : null;
  },

  _findPage(id) {
    function walk(list) {
      for (const c of list) {
        const p = c.pages.find(pp => pp.id === id);
        if (p) return p;
        const deep = walk(c.subchapters || []);
        if (deep) return deep;
      }
      return null;
    }
    return walk(this.workTree) || this.soloPages.find(p => p.id === id) || null;
  },

  // Move-Pfad ohne Drag — Combobox „Verschieben nach …". Nutzt dieselbe
  // Mutations- und Persist-Sequenz wie _onPageDrop, inklusive History-Push.
  async movePageToChapter(pageId, targetChIdRaw) {
    if (this.organizerSaving) return;
    const targetChId = parseInt(targetChIdRaw, 10) || 0;
    const page = this._findPage(pageId);
    if (!page) return;
    const fromChapId = page.chapter_id || 0;
    if (fromChapId === targetChId) return;
    const before = this._snapshotWorkstate();
    const removed = this._removePageFromBucket(fromChapId, pageId);
    if (!removed) return;
    removed.chapter_id = targetChId;
    const bucket = this._pagesBucket(targetChId);
    if (!bucket) { this._pagesBucket(fromChapId)?.push(removed); return; } // Rollback
    bucket.push(removed);
    // Ziel samt Vorfahren aufklappen: in einem zugeklappten Kapitel
    // verschwaende der Abschnitt kommentarlos aus der Liste.
    if (targetChId) this._openChapterChain(targetChId);
    const ok = await this._persistOrder({
      mirror: 'pages',
      affectedChapters: [fromChapId, targetChId],
    });
    if (ok) this._recordReorder(before);
    if (targetChId) {
      await this._reattachSortables();
      this._cardRoot()?.querySelector?.(`.organizer-page[data-page-id="${pageId}"]`)
        ?.scrollIntoView?.({ block: 'nearest' });
    }
  },

  // Kapitel unter seinen Geschwistern um `delta` (-1/+1) verschieben —
  // Tastatur-Pendant zum Kapitel-Drop innerhalb derselben Liste (Alt+Shift+↑/↓).
  // Am Rand der Geschwister-Liste: no-op (Ebenenwechsel ist Alt+Shift+←/→).
  async moveChapterBy(id, delta) {
    if (this.organizerSaving || this._searchQuery()) return false;
    const found = this._findChapter(id);
    if (!found) return false;
    const to = found.index + delta;
    if (to < 0 || to >= found.parentList.length) return false;
    const before = this._snapshotWorkstate();
    const [node] = found.parentList.splice(found.index, 1);
    found.parentList.splice(to, 0, node);
    const ok = await this._persistOrder({ mirror: 'chapters' });
    if (ok) this._recordReorder(before);
    await this._reattachSortables();
    return ok;
  },

  // Abschnitt innerhalb seines Kapitels (bzw. der Liste ohne Kapitel) um
  // `delta` verschieben — Tastatur-Pendant zum Abschnitts-Drop. Ins Nachbar-
  // kapitel geht es ueber „Verschieben nach" (movePageToChapter).
  async movePageBy(id, delta) {
    if (this.organizerSaving || this._searchQuery()) return false;
    const page = this._findPage(id);
    if (!page) return false;
    const chapId = page.chapter_id || 0;
    const bucket = this._pagesBucket(chapId);
    const from = bucket ? bucket.findIndex(p => p.id === id) : -1;
    const to = from + delta;
    if (from < 0 || to < 0 || to >= bucket.length) return false;
    const before = this._snapshotWorkstate();
    const [moved] = bucket.splice(from, 1);
    bucket.splice(to, 0, moved);
    const ok = await this._persistOrder({ mirror: 'pages', affectedChapters: [chapId] });
    if (ok) this._recordReorder(before);
    return ok;
  },

  // Promote: Kapitel ein Level hoeher (rueckt aus dem Eltern-Kapitel raus,
  // wird Geschwister des bisherigen Elternteils). Top-Level: no-op.
  async promoteChapter(id) {
    if (this.organizerSaving || !this.canPromoteChapter(id)) return;
    const found = this._findChapter(id);
    if (!found || found.node.depth <= 1) return;
    const before = this._snapshotWorkstate();
    const node = found.node;
    found.parentList.splice(found.index, 1);
    // Elternteil suchen → in dessen Liste direkt hinter ihm eintragen.
    const parentLoc = this._findChapter(found.parent.id);
    if (!parentLoc) {
      found.parentList.splice(found.index, 0, node); // Rollback
      return;
    }
    parentLoc.parentList.splice(parentLoc.index + 1, 0, node);
    this._setSubtreeDepth(node, node.depth - 1, parentLoc.parent ? parentLoc.parent.id : null);
    const ok = await this._persistOrder({ mirror: 'chapters' });
    if (ok) this._recordReorder(before);
    await this._reattachSortables();
  },

  // Demote: Kapitel ein Level tiefer (wird Sub-Kapitel des Vor-Geschwisters).
  async demoteChapter(id) {
    if (this.organizerSaving) return;
    if (!this.canDemoteChapter(id)) return;
    const found = this._findChapter(id);
    if (!found) return;
    const before = this._snapshotWorkstate();
    const node = found.node;
    const newParent = found.parentList[found.index - 1];
    found.parentList.splice(found.index, 1);
    newParent.subchapters = [...(newParent.subchapters || []), node];
    this._setSubtreeDepth(node, newParent.depth + 1, newParent.id);
    this.chapterOpen = { ...this.chapterOpen, [newParent.id]: true };
    const ok = await this._persistOrder({ mirror: 'chapters' });
    if (ok) this._recordReorder(before);
    await this._reattachSortables();
  },
};
