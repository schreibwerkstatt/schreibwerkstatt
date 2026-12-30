// Alpine.data('editorFindCard') — Sub-Komponente für Find & Replace im
// Notebook: Edit-Modus (Suchen & Ersetzen) und Leseansicht (nur Suchen).
//
// Eigener State: findOpen, findTerm, findReplace, findCaseSensitive,
//   findWholeWord, findMatches, findIndex, findX, findY, _findRecomputeTimer,
//   _findReflowDetach.
// Root behält: editMode, focusActive, renderedPageHtml, showEditorCard, setStatus(), t(),
//   _markEditDirty(). Zugriff via window.__app / $app.

import { editorFindCardMethods } from '../editor/find.js';
import { isFindShortcut } from '../utils/keys.js';
import { DIAGRAMS_DRAWN } from '../diagram/mermaid-view.js';
import { EVT } from '../events.js';
import { setPanelOpen } from '../usage-sessions.js';

export function registerEditorFindCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorFindCard', () => ({
    findOpen: false,
    findTerm: '',
    findReplace: '',
    findCaseSensitive: false,
    findWholeWord: false,
    findMatches: [],
    findIndex: -1,
    findX: 0,
    findY: 0,
    _findRecomputeTimer: null,
    _findReflowDetach: null,
    _findCardRO: null,
    _findAbort: null,

    init() {
      const abort = new AbortController();
      this._findAbort = abort;
      const { signal } = abort;

      // Ctrl/Cmd+F: im Edit-Modus Suchen & Ersetzen, in der Leseansicht nur
      // Suchen, sonst die Browser-Suche. Der Bucheditor hat seinen eigenen Griff
      // (book-editor-card.js). Bewusst im Sub statt auf dem Body-Keydown: hält
      // die Logik beim Feature.
      window.addEventListener('keydown', (event) => {
        if (!isFindShortcut(event) || !this._findAvailable()) return;
        event.preventDefault();
        this.openFind();
      }, { signal });

      // Find-Widget muss bei Buchwechsel/View-Reset geschlossen werden, sonst
      // bleibt der capture-phase Scroll-Listener am Window kleben (per Sub-
      // mount akkumuliert).
      window.addEventListener(EVT.BOOK_CHANGED, () => this.closeFind?.(), { signal });
      window.addEventListener(EVT.VIEW_RESET,   () => this.closeFind?.(), { signal });

      // Editor-Karte zu (Buchkarte geöffnet, Abschnittswechsel aus dem Edit-
      // Modus): die Treffer zeigen auf einen Text, der nicht mehr da ist.
      this.$watch(() => !!window.__app?.showEditorCard, (on) => { if (!on && this.findOpen) this.closeFind(); });

      // Offene Leiste über Lese-/Edit-Wechsel und neu gerenderten Lesetext
      // hinweg: Treffer im jetzt sichtbaren Container neu suchen.
      this.$watch(() => {
        const app = window.__app;
        return this.findOpen && !app?.editMode ? app?.renderedPageHtml : null;
      }, () => this.$nextTick(() => { if (this.findOpen) this.recomputeFindMatches(); }));

      document.addEventListener(DIAGRAMS_DRAWN, () => {
        if (this.findOpen && !window.__app?.editMode) this._refindKeepingCurrent();
      }, { signal });

      // Nutzungs-Event `panel.*` (usage-sessions.js): gezählt, solange sichtbar.
      this.$watch(() => this.findVisible(), (on) => setPanelOpen('find', on, 'notebook'));
    },

    destroy() {
      if (this._findRecomputeTimer) { clearTimeout(this._findRecomputeTimer); this._findRecomputeTimer = null; }
      this._uninstallFindReflow?.();
      this._findAbort?.abort();
      setPanelOpen('find', false);
    },

    ...editorFindCardMethods,
  }));
}
