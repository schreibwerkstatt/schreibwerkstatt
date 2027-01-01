// Alpine.data('editorReadBubbleCard') — Aktionsleiste an der Textmarkierung in
// der Leseansicht des Notebook-Editors (docs/notebook-editor.md «Lese-Bubble»).
// Gegenstück zur Bubble des Bearbeiten-Modus (editorToolbarCard): dieselbe Optik
// und dieselbe Mechanik, aber nur Aktionen, die den Text nicht verändern. Kern
// (Erscheinen, Lage, Tastatur, Suche, Buch-Chat): cards/selection-bubble.js.
//
// Alle Aktionen gehen über bestehende Root-Wege.
// Root behält: editMode, focusActive, showEditorCard, currentPage.

import { readSelectionStash } from '../ablage/stash-hotkey.js';
import { notebookReadView } from '../editor/notebook/read-view.js';
import { selectionBubbleMethods, selectionBubbleState } from './selection-bubble.js';

export function registerEditorReadBubbleCard() {
  if (typeof window === 'undefined' || !window.Alpine) return;
  window.Alpine.data('editorReadBubbleCard', () => ({
    ...selectionBubbleState(),
    ...selectionBubbleMethods,

    init() {
      this._initBubble();
      const later = () => this._schedule();
      this.$watch('$app.editMode', later);
      this.$watch('$app.renderedPageHtml', () => this.$nextTick(later));
    },
    destroy() { this._destroyBubble(); },

    _watchesPointer() { return window.__app?.showEditorCard && !window.__app.editMode; },

    _bubbleHost() {
      const app = window.__app;
      if (!app?.showEditorCard || app.editMode || app.focusActive || app.pageContentLoading) return null;
      return notebookReadView();
    },

    // ── Aktionen ──────────────────────────────────────────────────────────
    listen() { window.__app.ttsFromSelection(); },

    // Dieselben Wege wie ⌘/Strg+Shift+1 und +2: Zitat ins Eingabefeld, nichts gesendet.
    pageChat() { return window.__app.openPageAsideFromKeyboard('chat'); },
    idee() { return window.__app.openPageAsideFromKeyboard('ideen'); },

    // Der Buch-Chat weiss nicht, welcher Abschnitt offen war, darum steht er dabei.
    bookChat() { return this._draftBookChat('readBubble.bookChatDraft', { page: window.__app.currentPage?.name || '' }); },

    stash() { return readSelectionStash(window.__app)?.(); },

    // startEdit nimmt die Markierung mit (edit/carry-selection.js).
    edit() { return window.__app.startEdit(); },
  }));
}
