// Status-Ebene der Recherche-Karte: die zweite Ansicht des Boards.
//
// Die Liste zeigt den BESTAND (was habe ich gesammelt), das Status-Board den
// FORTSCHRITT (wo steht jeder Fund auf dem Weg in den Buchtext) — Spalten sind
// die vier Stufen aus shared.js#STATUSES, die Karte darin nennt die Stelle im
// Buch, an der der Fund gelandet ist (Kapitel-/Seiten-Verknuepfungen).
//
// Zwei Dinge, die hier bewusst NICHT passieren:
//   * Kein zweiter Lesepfad. Beide Ansichten rendern dieselbe `items`-Liste
//     desselben `/research`-Requests, mit derselben Filterleiste davor — sonst
//     zeigten Liste und Board bei aktivem Filter verschiedene Bestaende.
//   * Keine Sortierung ueber alle Spalten. Jede Spalte ordnet fuer sich
//     (cards/board-column-sort.js): von Hand per Drag (`research_items.sort_order`)
//     oder nach einem Kriterium im Spaltenkopf. Angeheftete stehen immer vorn.

import { loadSortable } from '../../lazy-libs.js';
import {
  patchSortableOnce,
  revertSortable,
  boardSortableOpts,
  endBoardDrag,
} from '../../sortable-dnd.js';
import { STATUSES, PLACE_LINK_KINDS } from './shared.js';
import { memoMethods } from '../../cards/card-memo.js';
import { tzOpts, localeTag, fetchJson } from '../../utils.js';
import { compareText } from '../../i18n.js';
import { SORT_MANUAL, columnSortMethods } from '../../cards/board-column-sort.js';
import { bookStill } from '../../cards/book-guard.js';

export const RESEARCH_SORT_KEYS = ['created', 'updated', 'title'];

/**
 * Ordnung innerhalb einer Spalte. Angeheftete zuerst, in jeder Sortierung.
 * `manual` = `sort_order`, bei Gleichstand (0 = nie einsortiert) die neueste
 * oben — dieselbe Ordnung wie COLUMN_SQL in db/research-order.js. Fundstuecke
 * ohne Titel stehen bei `title` in beiden Richtungen hinten.
 */
export function compareResearch(by = SORT_MANUAL, dir = 'asc') {
  const f = dir === 'desc' ? -1 : 1;
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const byId = (a, b) => (a.id || 0) - (b.id || 0);
  const inner = {
    created: (a, b) => f * (cmp(a.created_at || '', b.created_at || '') || byId(a, b)),
    updated: (a, b) => f * (cmp(a.updated_at || '', b.updated_at || '') || byId(a, b)),
    title: (a, b) => {
      if (!a.title !== !b.title) return a.title ? -1 : 1;
      return f * (compareText(a.title || '', b.title || '') || byId(a, b));
    },
  }[by] || ((a, b) => (a.sort_order || 0) - (b.sort_order || 0)
    || cmp(b.created_at || '', a.created_at || '') || byId(b, a));
  return (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || inner(a, b);
}

/** Bleiben die Angehefteten vorn, wenn die Karte an Position `at` faellt?
 *  `pins` = Zahl der uebrigen angehefteten Karten der Spalte. */
export function keepsPinOrder(at, pins, draggedPinned) { return draggedPinned ? at <= pins : at >= pins; }

export const rechercheStatusMethods = {
  // ── Ansicht ────────────────────────────────────────────────────────────────
  statuses() { return STATUSES; },
  statusLabel(s) { return window.__app.t(`recherche.status.${s}`); },
  // Unbekannter/leerer Wert (Alt-Datensatz, fremder Schreibpfad) zaehlt als
  // 'offen' — die Karte darf nicht aus dem Board fallen, nur weil ihr Status
  // nicht in der Liste steht.
  itemStatus(item) { return STATUSES.includes(item?.status) ? item.status : STATUSES[0]; },


  // Tooltip der Plakette: wer den Status wann gesetzt hat (status_by/_at, das
  // Board ist geteilt). Ohne Zuschreibung (Alt-Datensatz) nur die Achse.
  statusTip(item) {
    const app = window.__app;
    if (!item?.status_at) return app.t('recherche.status.label');
    const d = new Date(item.status_at);
    if (isNaN(d.getTime())) return app.t('recherche.status.label');
    const when = d.toLocaleDateString(localeTag(Alpine.store('shell').uiLocale), tzOpts({ day: 'numeric', month: 'short', year: 'numeric' }));
    const who = item.status_by_name || item.status_by || '';
    return who
      ? app.t('recherche.status.setBy', { who, when })
      : app.t('recherche.status.setAt', { when });
  },

  // Ein Pass ueber `items` fuer alle vier Spalten (Memo-Pattern: die Spalten
  // fragen ihre Liste mehrfach pro Render — Karten UND Zaehler). Deps sind die
  // Listen-Referenz und die Sortierung je Spalte: `_replaceItem` weist `items` neu zu, der Memo verfaellt also
  // bei jeder Statusaenderung.
  statusBuckets() {
    return this._memo('statusBuckets', [this.items, this.columnSort], () => {
      const out = {};
      for (const s of STATUSES) out[s] = [];
      for (const it of (this.items || [])) out[this.itemStatus(it)].push(it);
      for (const s of STATUSES) {
        const { by, dir } = this.colSort(s);
        out[s].sort(compareResearch(by, dir));
      }
      return out;
    });
  },
  itemsForStatus(status) { return this.statusBuckets()[status] || []; },

  // Sortierung je Spalte (Fragment board-col-sort.html, State `columnSort`).
  ...columnSortMethods(RESEARCH_SORT_KEYS),

  // Memo-Helper (cards/card-memo.js); `this._memos` wird in resetRecherche/loadRecherche geleert.
  ...memoMethods,

  // Verknuepfungen, die eine Stelle im Buch bezeichnen (Kapitel/Seite) — die
  // Antwort auf „wo ist das eingearbeitet". Read-only auf der Karte: entfernt
  // wird eine Verknuepfung in der Detailansicht, wo auch der Picker sitzt.
  placeLinks(item) {
    return (item?.links || []).filter(l => PLACE_LINK_KINDS.includes(l.target_kind));
  },
  // Zahl der uebrigen Verknuepfungen (Figur/Ort/Szene/Beat/Strang) als blosse
  // Andeutung — sie gehoeren thematisch dazu, aber nicht auf diese Achse.
  otherLinkCount(item) {
    return (item?.links || []).filter(l => !PLACE_LINK_KINDS.includes(l.target_kind)).length;
  },
  // „Eingearbeitet" ohne Stelle im Buch ist ein BEFUND, keine Korrektur: der
  // Fund gilt als verwendet, aber nirgends steht, wo. Gleiche Bauart wie das
  // Drift-Badge der Beat-Karte (Soll gesetzt, Ist nicht auffindbar).
  statusNeedsPlace(item) {
    return this.itemStatus(item) === 'eingearbeitet' && this.placeLinks(item).length === 0;
  },

  // ── Status setzen ──────────────────────────────────────────────────────────
  // Stufe setzen ohne Platz in der Spalte: Kebab-Menue (Liste + Detailansicht)
  // und Drag in eine sortierte Spalte. Der Drag an eine bestimmte Stelle setzt
  // Stufe und Platz in einem Request (_saveStatusOrder).
  async setItemStatus(item, status) {
    const still = bookStill();
    const app = window.__app;
    if (!item || !STATUSES.includes(status)) return;
    if (this.itemStatus(item) === status) return;
    // Optimistisch: sofort in der Zielspalte, bei Fehler zurueck — sonst
    // springt die Karte nach dem Drop bis zur Antwort in ihre Quellspalte
    // (sortable-dnd.js#revertSortable).
    const prev = (this.items || []).find(i => i.id === item.id) || item;
    this._replaceItem({ ...prev, status, sort_order: 0 });
    this.busy = true;
    try {
      const row = await this._patchItem(item.id, { status });
      if (!still()) return;
      this._replaceItem(row);
      // Die Indikatoren zaehlen nur offene Stufen.
      this._refreshItemCounts(row);
      // Der Server setzt den Rang beim Wechsel auf 0 — das Undo stellt ihn her.
      this._recordResearchFields?.(prev, row, ['status'], { ranksBefore: [{ id: row.id, sort_order: prev.sort_order || 0 }] });
      this.errorMessage = '';
    } catch {
      this._replaceItem(prev);
      if (still()) this.errorMessage = app.t('recherche.error.save');
    } finally {
      this.busy = false;
    }
  },

  // ── Drag & Drop (SortableJS, geteilter Kern in sortable-dnd.js) ────────────
  // Angebunden werden die vier Spalten-Container ([data-research-status-cell]).
  // Sie sind stabil, solange das Board im DOM steht (die Spalten sind fix, nur
  // ihr Inhalt wechselt) — reattached wird darum beim Ansichtswechsel, nicht bei
  // jeder Listenaenderung.
  async _ensureStatusBoard() {
    if (this.viewMode !== 'status' || !window.__app?.showRechercheCard) {
      this._destroyStatusSortables();
      return;
    }
    try { await loadSortable(); } catch { return; }
    await this.$nextTick();
    this._initStatusSortables();
  },

  _destroyStatusSortables() {
    for (const s of (this._statusSortables || [])) { try { s.destroy(); } catch {} }
    this._statusSortables = [];
    // Ein durch Teardown unterbrochener Drag darf die aufgeblaehten Drop-Zonen
    // nicht stehen lassen.
    endBoardDrag();
  },

  _initStatusSortables() {
    const Sortable = window.Sortable;
    if (!Sortable) return;
    patchSortableOnce(Sortable);
    this._destroyStatusSortables();
    const cells = this.$root?.querySelectorAll('[data-research-status-cell]') || [];
    if (!cells.length) return;
    // Karten-Board-Optionen + Drag-Zustand: sortable-dnd.js#boardSortableOpts.
    const opts = boardSortableOpts(Sortable, {
      draggable: '.research-status-card',
      handle: '.research-status-grip',
      group: { name: 'research-status', pull: true, put: ['research-status'] },
      // Angeheftete stehen immer vorn: ein Zug in der Spalte ueber diese Grenze
      // hinweg spraenge nach dem Ablegen zurueck, darum folgt der Platzhalter
      // dorthin gar nicht. In eine andere Spalte faellt die Karte ueberall.
      onMove: (evt) => evt.to !== evt.from || this._moveKeepsPins(evt),
      onEnd: (evt) => this.onStatusSortEnd(evt),
    });
    for (const el of cells) {
      this._statusSortables.push(new Sortable(el, { ...opts, sort: this.isColumnManual(el.dataset.researchStatusCell || '') }));
    }
  },

  // Umgeschaltet an den bestehenden Instanzen (Watcher in recherche-card.js):
  // in einer sortierten Spalte ordnete das Kriterium die Karte gleich wieder um.
  _applyManualSortOption() {
    for (const s of (this._statusSortables || [])) {
      try { s.option('sort', this.isColumnManual(s.el?.dataset?.researchStatusCell || '')); } catch { /* schon weg */ }
    }
  },

  _moveKeepsPins(evt) {
    const pinned = (el) => !!(this.items || []).find(i => String(i.id) === el.dataset.researchCardId)?.pinned;
    const cards = [...evt.to.querySelectorAll('[data-research-card-id]')].filter(el => el !== evt.dragged);
    const rel = cards.indexOf(evt.related);
    const at = rel < 0 ? cards.length : rel + (evt.willInsertAfter ? 1 : 0);
    return keepsPinOrder(at, cards.filter(pinned).length, pinned(evt.dragged));
  },

  // Immer zuerst reverten: Alpine x-for ist alleiniger DOM-Besitzer. Vorher wird
  // aus dem DOM nur abgelesen, wohin die Karte fiel.
  async onStatusSortEnd(evt) {
    const itemId = parseInt(evt.item?.dataset?.researchCardId, 10);
    const target = evt.to?.dataset?.researchStatusCell || '';
    const domIds = [...(evt.to?.querySelectorAll('[data-research-card-id]') || [])]
      .map(el => parseInt(el.dataset.researchCardId, 10));
    const sameCell = evt.from === evt.to;
    revertSortable(evt);
    if (this.busy || !Number.isFinite(itemId) || !STATUSES.includes(target)) return;
    const item = (this.items || []).find(i => i.id === itemId);
    if (!item) return;
    if (this.isColumnManual(target)) {
      if (!sameCell || evt.oldIndex !== evt.newIndex) await this._saveStatusOrder(item, target, domIds);
    } else if (!sameCell) await this.setItemStatus(item, target);
  },

  // Stufe und Platz in EINEM Request: zwei nacheinander zeigten die Karte bis zur
  // zweiten Antwort oben in der Zielspalte. Der Server nummeriert die ganze
  // Spalte, auch was der Filter ausblendet (db/research-order.js).
  async _saveStatusOrder(item, status, domIds) {
    const still = bookStill();
    const prevRows = new Map((this.items || []).map(i => [i.id, i]));
    const shown = new Map(domIds.map((id, i) => [id, i + 1]));
    this.items = this.items.map((i) => {
      if (!shown.has(i.id)) return i;
      return { ...i, sort_order: shown.get(i.id), ...(i.id === item.id ? { status } : {}) };
    });
    this.busy = true;
    try {
      const r = await fetchJson('/research/order', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: Alpine.store('nav').selectedBookId, moved_id: item.id, ids: domIds, status }),
      });
      if (!still()) return;
      const saved = new Map(r.after.map(x => [x.id, x.sort_order]));
      this.items = this.items.map((i) => {
        const row = i.id === item.id ? r.item : i;
        return { ...row, sort_order: saved.get(i.id) ?? prevRows.get(i.id)?.sort_order ?? 0 };
      });
      this._recordResearch?.({
        kind: 'item-order', id: item.id,
        statusBefore: this.itemStatus(item), statusAfter: status, before: r.before, after: r.after,
      });
      if (this.itemStatus(item) !== status) this._refreshItemCounts(r.item);
      this.errorMessage = '';
    } catch {
      this.items = this.items.map(i => (shown.has(i.id) ? prevRows.get(i.id) || i : i));
      if (still()) this.errorMessage = window.__app.t('recherche.error.save');
    } finally {
      this.busy = false;
    }
  },
};
