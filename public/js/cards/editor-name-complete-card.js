// editorNameCompleteCard — Namens-Autovervollständigung im Notebook-Editor
// (Sub-Komponente, unsichtbarer Anker in editor-notebook.html). Logik:
// editor/notebook/name-complete.js; Doku: docs/notebook-editor.md
// «Namens-Autovervollständigung».
//
// Die Karte besitzt nur den Lebenszyklus: Controller anlegen, bei Moduswechsel,
// Abschnittswechsel, Buchwechsel und beim Ausschalten den Vorschlag verwerfen.

import { createNameComplete } from '../editor/notebook/name-complete.js';

export function registerEditorNameCompleteCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorNameCompleteCard', () => ({
    // AbortController aller Listener; der Controller lebt in seiner Closure
    // (DOM-Knoten gehören nicht in Alpines reaktiven Proxy).
    _abort: null,

    init() {
      this._abort = new AbortController();
      const ctl = createNameComplete({ signal: this._abort.signal });
      const hide = () => ctl.hide();
      this.$watch(() => window.__app?.editMode, hide);
      this.$watch(() => window.__app?.focusActive, hide);
      this.$watch(() => window.__app?.currentPage?.id, hide);
      this.$watch(() => Alpine.store('shell').nameAutocomplete, hide);
      this.$watch(() => Alpine.store('nav').selectedBookId, () => ctl.resetBook());
    },

    destroy() {
      this._abort?.abort();
      this._abort = null;
    },
  }));
}
