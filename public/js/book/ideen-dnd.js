// Ziehen in der Ideen-Leiste, gespreadet in ideenCard: eine offene Idee am Griff
// umordnen (dieselbe Position wie im Ideen-Board, `sort_order`) oder auf einen
// Eintrag im Seitenbaum legen (ideen-board/tree-drop.js, geteilt mit dem Board).
// Mechanik und Optik: sortable-dnd.js#boardSortableOpts.

import { fetchJson } from '../utils.js';
import { loadSortable } from '../lazy-libs.js';
import { patchSortableOnce, revertSortable, boardSortableOpts, endBoardDrag, droppedInside } from '../sortable-dnd.js';
import { cellOrderAfterDrop } from '../cards/board-column-sort.js';
import { isTempIdeeId } from '../repo/ideen-queue.js';
import { ideeStatus, compareIdeeManual, ideenPlace } from './ideen-shared.js';
import { ideenBoardTreeDrop } from './ideen-board/tree-drop.js';

export const ideenDndMethods = {
  ...ideenBoardTreeDrop,

  // Aus dem x-init der Liste: sie entsteht neu, sobald wieder etwas offen ist.
  async bindIdeenDnd(el) {
    let Sortable;
    try { Sortable = await loadSortable() || window.Sortable; } catch { return; }
    if (!Sortable || !el.isConnected) return;
    patchSortableOnce(Sortable);
    this._unbindIdeenDnd();
    this._ideenSortable = new Sortable(el, boardSortableOpts(Sortable, {
      draggable: '.idee-item',
      handle: '.idee-grip',
      // Knapp neben der Liste losgelassen gilt der Platzhalter (_onIdeeDrop).
      revertOnSpill: false,
      // Umordnen nur in der Reihenfolge des Boards und innerhalb einer Stufe:
      // alles andere ordnete `_sortIdeen` gleich wieder um.
      onMove: (evt) => this.ideenSort === 'manual'
        && evt.related?.dataset?.ideeStatus === evt.dragged?.dataset?.ideeStatus,
      onStart: () => this._trackTreeDrop(),
      onEnd: (evt) => this._onIdeeDrop(evt),
    }));
  },

  _unbindIdeenDnd() {
    try { this._ideenSortable?.destroy(); } catch { /* schon weg */ }
    this._ideenSortable = null;
    endBoardDrag();
    this._stopTreeDrop();
  },

  // Der Griff steht beim Überfahren an der Stelle des Stufen-Punkts und nennt dessen Wort mit.
  dragTipIdee(idee) {
    const tip = window.__app.t(this.ideenSort === 'manual' ? 'ideen.drag' : 'ideen.dragMove');
    return this.ideeStatusBadgeShown(idee) ? `${this.statusLabel(ideeStatus(idee))}. ${tip}` : tip;
  },

  async _onIdeeDrop(evt) {
    const target = this._endTreeDrop();
    const inside = droppedInside(evt, evt.from.closest('.aside-split-aside'));
    const id = Number(evt.item?.dataset?.ideeId);
    const domIds = [...evt.to.querySelectorAll('[data-idee-id]')].map(el => Number(el.dataset.ideeId));
    revertSortable(evt);
    const idee = (this.ideen || []).find(i => i.id === id);
    if (!idee) return;
    if (target) return this._dropIdeeOnTree(idee, target);
    if (inside && evt.oldIndex !== evt.newIndex) return this._saveIdeenOrder(idee, domIds);
  },

  // Umzug und Reihenfolge gehen nacheinander zum Server: gezogen wird in Serie,
  // und die Anzeige steht schon auf dem Ziel. Ein überholter Umzug liesse den
  // alten Rang am neuen Ort stehen.
  _queueIdeeWrite(write) {
    const run = (this._ideeWrites || Promise.resolve()).then(write);
    this._ideeWrites = run.catch(() => {});
    return run;
  },

  // Der Baumeintrag eines Einabschnitts-Kapitels meint seinen Abschnitt (ein Ort,
  // ein Anker); der eigene Ort der Leiste ist kein Umzug.
  async _dropIdeeOnTree(idee, target) {
    const [kind, rawId] = target.split(':');
    const place = ideenPlace(Alpine.store('nav').tree, { kind, id: Number(rawId) });
    const key = this._ideenPlaceKey(place);
    if (!key || key === this._ideenPlaceKey()) return;
    await this.moveIdeeTo(idee, key);
  },

  // Zelle = die Ideen dieser Stufe am Ort der Leiste, wie im Board. Optimistisch;
  // jeder Request trägt die ganze Zelle, darum entscheidet der letzte: er
  // bestätigt seine Reihenfolge oder kehrt zur letzten gespeicherten zurück
  // (`saved`). Offline vorgemerkte kennt der Server noch nicht: sie bleiben ohne
  // Rang oben.
  async _saveIdeenOrder(idee, domIds) {
    if (isTempIdeeId(idee.id)) return;
    const place = this._ideenPlaceKey();
    const cell = this.ideen.filter(i => ideeStatus(i) === ideeStatus(idee) && !isTempIdeeId(i.id)).sort(compareIdeeManual);
    const cellIds = cell.map(i => i.id);
    const ids = cellOrderAfterDrop(cellIds, domIds.filter(id => cellIds.includes(id)), idee.id);
    const rank = new Map(ids.map((id, i) => [id, i + 1]));
    const key = `${place}|${ideeStatus(idee)}`;
    const writes = this._orderWrites;
    const entry = writes[key] || { seq: 0, saved: new Map(cell.map(i => [i.id, i.sort_order || 0])) };
    writes[key] = entry;
    const seq = ++entry.seq;
    const apply = (orders) => {
      this.ideen = this._sortIdeen(this.ideen.map(i => (orders.has(i.id) ? { ...i, sort_order: orders.get(i.id) } : i)));
    };
    apply(rank);
    let failed = false;
    try {
      await this._queueIdeeWrite(() => fetchJson('/ideen/order', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ book_id: idee.book_id, ids }),
      }));
      entry.saved = rank;
    } catch { failed = true; }
    if (seq === entry.seq) {
      delete writes[key];
      // Auch nach Erfolg: ein Laden während des Speicherns brachte noch die alte Reihenfolge.
      apply(entry.saved);
    }
    if (place === this._ideenPlaceKey()) this.errorMessage = failed ? window.__app.t('ideen.error.save') : '';
  },
};
