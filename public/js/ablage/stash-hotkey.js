// ⌘/Strg+Shift+8 mit Markierung: markierten Text in die Ablage kopieren, aus jeder
// Karte, ohne die Leiste zu öffnen (docs/ablage.md «Per Tastatur ablegen»). Ohne
// Markierung öffnet dasselbe Kürzel die Ablage (ablage-panel.js).
//
// Mit Auszeichnung kommt, was Manuskript oder Chat-Antwort ist; aus jeder anderen
// Fläche und aus Textfeldern der reine Text — ihr Markup (Knöpfe, Chips) gehört
// nicht in ein Manuskript. Nicht im Focus-Editor (hat keine Ablage).

import { behindDialog, dialogOpen, takeHotkey } from '../app/pane-focus.js';
import { chatSelection } from '../chat/chat-idee-selection.js';
import { notebookReadView, withoutTodoLabels } from '../editor/notebook/read-view.js';
import { NORMAL_SELECTOR } from '../editor/shared/active-editor.js';
import { passageFromRange, passageFromSelectionIn, selectionRangeIn } from './ablage-html.js';
import { stashPassage } from './ablage-list.js';
import { plainToPassage } from './ablage-transfer.js';

const PANEL_SEL = '.card--ablage';
// Nur-Lese-Ansichten mit Manuskripttext: Revision, Fassung.
const VIEW_SEL = '.revision-viewer__content, .snapshot-reader__diff';

export function isStashHotkey(event) {
  return !!(event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.code === 'Digit8';
}

/** Markierter Text eines Textfelds, sonst ''. Passwort- und Suchfelder liefern nichts. */
export function fieldSelection(el) {
  const isField = el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && el.type === 'text');
  if (!isField || el.classList?.contains('filter-search-input')) return '';
  const { selectionStart: a, selectionEnd: b } = el;
  return a != null && b > a ? el.value.slice(a, b) : '';
}

const _elementOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement);

/** Markierung der Notebook-Leseansicht → Funktion, die sie mit Auszeichnung und
 *  Herkunftsabschnitt ablegt, oder null. Auch für die Lese-Bubble. */
export function readSelectionStash(app) {
  const read = notebookReadView();
  const range = selectionRangeIn(read);
  const passage = range && withoutTodoLabels(read, () => passageFromRange(range));
  return passage ? () => stashPassage(passage.html, { pageId: _openPageId(app) }) : null;
}

const _openPageId = (app) => (app.showEditorCard && Number.isInteger(app.currentPage?.id) ? app.currentPage.id : null);

// Was ist markiert? → Funktion, die es ablegt, oder null.
function _stashAction(app) {
  const active = document.activeElement;
  if (active?.closest?.(PANEL_SEL)) return null;
  const field = fieldSelection(active);
  if (field) return behindDialog(active) ? null : () => stashPassage(plainToPassage(field));

  const sel = document.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const el = _elementOf(sel.getRangeAt(0).startContainer);
  if (!el || el.closest(PANEL_SEL) || behindDialog(el)) return null;

  const book = window.__bookEditorCard;
  if (app.showBookEditorCard && book?.canMoveToStash()) return () => book.copySelectionToStash();
  if (app.editMode && el.closest(NORMAL_SELECTOR)) return () => app.copySelectionToStash();

  if (selectionRangeIn(notebookReadView())) return readSelectionStash(app);
  const chat = chatSelection(sel);
  const view = el.closest(VIEW_SEL);
  const rich = (chat || view) && passageFromSelectionIn(chat?.host || view);
  const html = rich || plainToPassage(sel.toString());
  return html ? () => stashPassage(html, { pageId: view?.matches('.revision-viewer__content') ? _openPageId(app) : null }) : null;
}

export const stashHotkeyMethods = {
  // Vor handleAsideHotkey: mit Markierung wird abgelegt, sonst geöffnet.
  handleStashHotkey(event) {
    if (!isStashHotkey(event) || event.defaultPrevented) return;
    if (this.focusActive || !window.Alpine.store('nav').selectedBookId) return;
    const stash = this.canEdit() ? _stashAction(this) : null;
    if (stash) {
      event.preventDefault();
      if (!event.repeat) return stash();
    } else if (!this.isAdminOnly && !dialogOpen()) {
      return takeHotkey(this, event, () => this.toggleAblageAnywhere({ focus: true }));
    }
  },
};
