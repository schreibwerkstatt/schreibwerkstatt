// Rueckgaengig/Wiederholen im Tabellen-Dialog.
//
// Eigener Stapel statt des Browser-Undos der Felder: eine entfernte Zeile oder
// ein Einfuegen ueber gefuellte Zellen kennt der Browser nicht, und jedes
// programmatisch gesetzte Feld loescht dessen Verlauf. Ein Schritt ist ein
// Stand des Gitters (Modell ohne Beschriftung, Schluessel-Listen, Kopfzeilen-
// Stash) als JSON; die Beschriftung behaelt ihr eigenes Feld-Undo.
//
// Der Stapel lebt nur, solange der Dialog offen ist. Das Undo des Abschnitts
// (notebook/history.js) sieht erst das Uebernehmen, als einen Schritt.

import { matchHistoryCommand } from '../../shared/shortcuts.js';

const MAX_STEPS = 50;
// Zeichen ueber alle Schritte — ein Gitter am Deckel (400 × 24) wiegt rund
// 700 KB je Stand.
const MAX_CHARS = 8_000_000;
// Tippen in derselben Zelle zaehlt bis zu dieser Pause als ein Schritt.
const TYPE_PAUSE_MS = 1000;

const CAPTION_ID = 'table-caption-input';

export const tableHistoryMethods = {
  tableHistoryReset() {
    this._tableHist = { undo: [], redo: [], cell: null, at: 0 };
  },

  tableCanUndo() { return !!this._tableHist?.undo.length; },
  tableCanRedo() { return !!this._tableHist?.redo.length; },

  _tableSnap() {
    const { caption, captionText, captionHtml, ...grid } = this.tableModelState;
    return JSON.stringify({
      grid, rows: this.tableRowIds, cols: this.tableColIds, stash: this._tableHeaderStash,
    });
  },

  _tablePush(snap) {
    const h = this._tableHist;
    h.undo.push(snap);
    h.redo = [];
    let size = h.undo.reduce((n, s) => n + s.length, 0);
    while (h.undo.length > 1 && (h.undo.length > MAX_STEPS || size > MAX_CHARS)) size -= h.undo.shift().length;
  },

  /** Eine Gitter-Aktion als EINEN Schritt ausfuehren; Aktionen darin (Einfuegen
   *  legt Zeilen und Spalten an) zaehlen dazu. Aendert sie nichts, entsteht
   *  keiner. */
  _tableStep(fn) {
    if (!this._tableHist || this._tableHist.busy) { fn(); return; }
    const before = this._tableSnap();
    this._tableHist.busy = true;
    try { fn(); } finally { this._tableHist.busy = false; }
    if (this._tableSnap() === before) return;
    this._tablePush(before);
    this._tableHist.cell = null;
  },

  /** Tippen in ein Zellenfeld: ein Schritt je Zelle und Schreibpause. */
  tableTypeCell(cell, value) {
    if (!cell || String(value ?? '') === cell.text) return;
    const h = this._tableHist;
    const now = Date.now();
    if (h) {
      if (h.cell !== cell || now - h.at > TYPE_PAUSE_MS) this._tablePush(this._tableSnap());
      h.cell = cell;
      h.at = now;
    }
    this.tableSetCell(cell, value);
  },

  tableUndo() { this._tableTravel('undo', 'redo'); },
  tableRedo() { this._tableTravel('redo', 'undo'); },

  _tableTravel(from, to) {
    const h = this._tableHist;
    if (!h?.[from].length) return;
    const addr = globalThis.document?.activeElement?.dataset?.cell?.split(':').map(Number);
    h[to].push(this._tableSnap());
    const s = JSON.parse(h[from].pop());
    const { caption, captionText, captionHtml } = this.tableModelState;
    this.tableModelState = { caption, captionText, captionHtml, ...s.grid };
    this.tableRowIds = s.rows;
    this.tableColIds = s.cols;
    this._tableHeaderStash = s.stash;
    h.cell = null;
    // Stand der Fokus im Gitter, bleibt er dort (die Zelle kann weg sein).
    if (!addr) return;
    const r = Math.max(this.tableHasHeader() ? -1 : 0, Math.min(addr[0], s.grid.rows.length - 1));
    this.tableFocusCell(r, Math.min(addr[1], this.tableCols() - 1));
  },

  /** Tasten im Dialog (Strg/Cmd+Z, +Umschalt+Z, +Y). true = verbraucht. */
  tableHistoryKey(e) {
    const cmd = matchHistoryCommand(e);
    if (!cmd || e.target?.id === CAPTION_ID) return false;
    e.preventDefault();
    if (cmd === 'undo') this.tableUndo(); else this.tableRedo();
    return true;
  },
};
