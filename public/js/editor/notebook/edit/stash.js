// Ablage im Notebook-Editor (docs/ablage.md): Markierung «In Ablage verschieben»
// oder «In Ablage kopieren» (Bubble) und eine abgelegte Passage an der Cursor-Position einfügen (Leiste
// «Ablage», cards/ablage-card.js). Notebook-only — im Fokusmodus fasst keiner
// der Wege etwas an (Focus-Editor stabilisiert, docs/stabilisiert.md).
//
// Verschieben: ERST ablegen (POST), DANN im Text entfernen. Scheitert das
// Ablegen, bleibt der Text stehen. Hat sich die Markierung während des Requests
// verändert (weitergetippt, Seite gewechselt, Remote-Merge), bleibt der Text
// ebenfalls stehen — die Passage liegt dann trotzdem in der Ablage, der Hinweis
// sagt es. Entfernen ist ein eigener Undo-Schritt; Undo holt den Text zurück,
// die Passage bleibt in der Ablage.
//
// Einfügen läuft über den Paste-Pfad (`_onEditPaste`) mit der editor-eigenen
// Clipboard-Fassung — eigener Undo-Schritt, eine Markierung wird ersetzt,
// Blockgrenzen/atomare Blöcke/Bildkopien wie beim Einfügen aus der Zwischenablage.

import { editorHost } from './_shared.js';
import { deleteRangeClean } from '../line-merge.js';
import { passageFromRange, pasteEventFor, rangeStillHolds } from '../../../ablage/ablage-html.js';
import { postStash, stashErrorMessage, stashToast } from '../../../ablage/ablage-list.js';
import { tRaw } from '../../../i18n.js';

function _rangeIn(editEl) {
  const sel = document.getSelection();
  if (!editEl || !sel?.rangeCount) return null;
  const range = sel.getRangeAt(0);
  return editEl.contains(range.startContainer) && editEl.contains(range.endContainer) ? range : null;
}

export const stashMethods = {
  // Markierung ablegen (gemeinsamer Teil von Verschieben und Kopieren). Liefert,
  // was das Entfernen danach braucht, oder null (nichts markiert, Fehler gemeldet).
  async _stashSelection() {
    const app = editorHost();
    if (!app?.editMode || app.focusActive || this._stashBusy) return null;
    const editEl = this._getEditEl();
    const range = _rangeIn(editEl);
    if (!range || range.collapsed) return null;
    const passage = passageFromRange(range);
    if (!passage) return null;
    const bookId = window.Alpine?.store('nav')?.selectedBookId;
    const pageId = app.currentPage?.id;
    // Live-Range: wird jede Änderung im markierten Bereich mitgehen — darüber
    // erkennt der Rückweg, ob noch dieselbe Passage dasteht.
    const kept = range.cloneRange();
    this._stashBusy = true;
    try {
      await postStash(bookId, { html: passage.html, pageId: Number.isInteger(pageId) ? pageId : null });
    } catch (e) {
      stashToast(stashErrorMessage(e), 'err');
      return null;
    } finally {
      this._stashBusy = false;
    }
    return { editEl, pageId, kept, passage };
  },

  // Text und Markierung bleiben stehen.
  async copySelectionToStash() {
    if (await this._stashSelection()) stashToast(tRaw('ablage.added'), 'ok');
  },

  async moveSelectionToStash() {
    const stashed = await this._stashSelection();
    if (!stashed) return;
    if (this.takePassageOut(stashed)) stashToast(tRaw('ablage.moved'), 'ok');
    else stashToast(tRaw('ablage.movedKept'), 'warn');
  },

  // Steht die gemerkte Passage `{ editEl, pageId, kept, passage }` noch unverändert da?
  passageStillThere({ editEl, pageId, kept, passage }) {
    const app = editorHost();
    return !!app?.editMode && !app.focusActive && app.currentPage?.id === pageId
      && this._getEditEl() === editEl && kept.startContainer.isConnected
      && editEl.contains(kept.startContainer) && rangeStillHolds(kept, passage);
  },

  // Sie aus dem Text nehmen, ein eigener Undo-Schritt. Rückgabe false: inzwischen
  // verändert, nichts angefasst. Auch für «In anderen Abschnitt» (toolbar/to-section.js).
  takePassageOut(picked) {
    if (!this.passageStillThere(picked)) return false;
    const { editEl, kept } = picked;
    editEl.focus({ preventScroll: true });
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(kept);
    this._historyPushNow?.();
    if (!deleteRangeClean(editEl)) document.execCommand('delete');
    this._markEditDirty();
    this._historyPushNow?.();
    return true;
  },

  // Aus der Leiste gezogen (input.js#_onEditDrop): Caret an die Ablegestelle, dann
  // derselbe Weg wie «Einfügen». Eine Markierung im Text bleibt dabei stehen.
  // In einem atomaren Block (Tabelle, Chip) geht es dahinter weiter.
  _dropStashPassage(insert, at) {
    const editEl = this._getEditEl();
    const range = document.createRange();
    if (at) range.setStart(at.startContainer, at.startOffset);
    else range.selectNodeContents(editEl);
    range.collapse(!!at);
    const node = range.startContainer;
    let atomic = (node.nodeType === 1 ? node : node.parentElement)?.closest('[contenteditable="false"]');
    while (atomic && editEl.contains(atomic)) {
      const next = atomic.parentElement === editEl ? atomic.nextElementSibling : null;
      if (next && next.getAttribute('contenteditable') !== 'false') range.setStart(next, 0);
      else range.setStartAfter(atomic);
      range.collapse(true);
      atomic = atomic.parentElement.closest('[contenteditable="false"]');
    }
    editEl.focus({ preventScroll: true });
    const sel = document.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    return insert();
  },

  // Aus der Leiste. Ohne Caret im Text: an die zuletzt gemerkte Stelle
  // (aside-hotkeys.js#returnFromAside), sonst ans Ende.
  insertStashPassage(entry) {
    const app = editorHost();
    if (!entry?.html || !app?.editMode || app.focusActive) return false;
    const editEl = this._getEditEl();
    if (!editEl) return false;
    if (!_rangeIn(editEl)) app.returnFromAside?.();
    if (!_rangeIn(editEl)) {
      const end = document.createRange();
      end.selectNodeContents(editEl);
      end.collapse(false);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(end);
    }
    editEl.focus({ preventScroll: true });
    this._onEditPaste(pasteEventFor(entry.html));
    return true;
  },
};
