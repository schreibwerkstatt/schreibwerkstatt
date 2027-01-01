// Alpine.data('editorNotebookCard') — Sub-Komponente für den Normal-Editor
// (Notizbuch-Modus). Pendant zu editorFocusCard.
//
// Hostet die volle Edit-Pipeline (startEdit/saveEdit/cancelEdit/quickSave,
// Autosave, Draft, Conflict, Lock/Presence) und die Reload-Wiederaufnahme
// aus `normal.snapshot`. Root spreaded nur dünne Forwarder via
// [editor/notebook/trampoline.js] und greift hier über `window.__notebookCard`
// zu.

import { notebookCardMethods } from '../editor/notebook/card.js';
import { notebookEditMethods } from '../editor/notebook/edit.js';
import { notebookHistoryMethods } from '../editor/notebook/history.js';
import { formatMarksMethods } from '../editor/notebook/format-marks.js';
import { readabilityGutterMethods } from '../editor/notebook/readability-gutter.js';
import { EVT } from '../events.js';

export function registerEditorNotebookCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorNotebookCard', () => ({
    _notebookRestoreSnapshot: null,
    // Undo/Redo: Session-scoped Historie (siehe editor/notebook/history.js,
    // Kern in editor/shared/edit-history.js). Instanz entsteht beim ersten
    // Zugriff — `startEdit` ruft `_historyReset(initialHtml)`.
    _editHistory: null,
    // Reaktivitäts-Zähler für notebookCanUndo/-Redo (onChange des Kerns) —
    // der Stack selbst lebt in einer Closure, die Alpine nicht sieht.
    _historyRev: 0,
    // «In Ablage verschieben/kopieren» läuft (edit/stash.js) — kein zweiter Klick.
    _stashBusy: false,
    // Letzter Cmd/Strg+S-Druck, für «zweimal = speichern und schliessen» (edit/save-hotkey.js).
    _lastSaveKey: null,
    // Steuerzeichen-Overlay (Soft-Break-Marken ↵): Listener-/Observer-Handles
    // (siehe editor/notebook/format-marks.js).
    _formatMarksRaf: null,
    _formatMarksRO: null,
    _formatMarksAbort: null,
    // Globale Listener der Karte (DIAGRAMS_REDRAWN, Bild-load): in destroy() abgeräumt.
    _notebookAbort: null,

    _editDragInside: false,
    _splitBusy: false,
    _readabilityBlocks: [], _readabilityScrollTop: 0,

    init() {
      // Globaler Selbst-Ref für die Root-Trampoline. Pendant zu __focusCard /
      // __app. Alpine bindet `this` automatisch beim Method-Aufruf, das
      // einfache Festhalten der reaktiven Sub-Instanz reicht.
      window.__notebookCard = this;
      this._notebookAbort = new AbortController();
      this._setupNotebookRestore();
      this._setupNotebookDiagrams();
      this._setupNotebookCaptionNumbers();
      this._setupNotebookTodoLabels();
      this._setupNotebookPageHeight();
      this._setupNotebookTipReset();
      // Lesbarkeit je Absatz: zeichnet auf jedes Recompute der Stilmarkierungen
      // (editor/notebook/readability-gutter.js); Klick auf einen Streifen springt.
      window.addEventListener(EVT.STYLE_MARKS_UPDATED, (e) => this._onStyleMarksUpdated(e), { signal: this._notebookAbort.signal });
      document.addEventListener('click', (e) => this._onReadabilityStripeClick(e), { signal: this._notebookAbort.signal });
      window.addEventListener('scroll', (e) => this._onReadabilityScroll(e), { capture: true, passive: true, signal: this._notebookAbort.signal });
      // Schreibsprint endet: ungespeicherten Text jetzt speichern statt im
      // Autosave-Fenster (60–120 s) — der Server zählt die Bilanz aus Revisionen.
      window.addEventListener(EVT.SPRINT_FLUSH, (e) => {
        const app = window.__app;
        if (app?.editMode && app.editDirty && !app.editSaving) e.detail?.waits?.push(this.quickSave('sprint'));
      }, { signal: this._notebookAbort.signal });
    },

    destroy() {
      this._notebookAbort?.abort();
      this._notebookAbort = null;
      if (window.__notebookCard === this) window.__notebookCard = null;
    },

    ...notebookCardMethods,
    ...notebookEditMethods,
    ...notebookHistoryMethods,
    ...formatMarksMethods,
    ...readabilityGutterMethods,
  }));
}
